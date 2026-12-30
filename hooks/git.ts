import type { Activity, Change, Snapshot, Tree } from '../types'

export type Run = (
  argv: readonly string[],
) => Promise<{ exitCode: number; stdout: string; stderr: string; isStdoutTruncated?: boolean }>

/** 路径的修改时间；目录取其直接内容里最新的一个，读不到为 0。 */
export type ModifiedAt = (path: string, isDirectory: boolean) => Promise<number>

/** 与主分支的比较和最近提交只取决于提交号，缓存后每轮刷新只需跑 status。 */
export type Cache = Map<string, string>

const MAX_CHANGES = 40
const MAX_TIMED = 200
const MAX_ACTIVITY = 20

// --no-optional-locks：后台轮询不抢 index.lock，不会妨碍正在执行的 git 命令。
const git = (path: string, ...args: string[]) => [
  'git', '--no-optional-locks', '-C', path, ...args,
]

export const samePath = (a: string, b: string) =>
  normalize(a).toLowerCase() === normalize(b).toLowerCase()

export const normalize = (path: string) =>
  path.trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/(.)\/+$/, '$1')

export const baseName = (path: string) =>
  normalize(path).split('/').at(-1) || path

type Listed = Pick<Tree, 'path' | 'branch' | 'head' | 'isLocked' | 'isMissing'> & {
  isBare: boolean
}

export function parseList(text: string): Listed[] {
  const all: Listed[] = []
  for (const line of text.split('\0')) {
    const space = line.indexOf(' ')
    const key = space < 0 ? line : line.slice(0, space)
    const value = space < 0 ? '' : line.slice(space + 1)
    if (key === 'worktree') {
      all.push({
        path: value, branch: null, head: '',
        isLocked: false, isMissing: false, isBare: false,
      })
      continue
    }
    const tree = all.at(-1)
    if (tree === undefined) continue
    if (key === 'HEAD') tree.head = value
    if (key === 'branch') tree.branch = value.replace(/^refs\/heads\//, '')
    if (key === 'locked') tree.isLocked = true
    if (key === 'prunable') tree.isMissing = true
    if (key === 'bare') tree.isBare = true
  }
  return all
}

/** 第 n 个空格之后的全部内容：路径本身可能含空格。 */
const after = (line: string, n: number) => line.split(' ').slice(n).join(' ')

export function parseStatus(text: string) {
  const counts = { staged: 0, edited: 0, untracked: 0, conflict: 0 }
  const changes: Change[] = []
  let total = 0
  let upstream: string | null = null
  let toPush: number | null = null
  let toPull: number | null = null

  const add = (kind: Change['kind'], code: string, path: string) => {
    total += 1
    if (changes.length < MAX_TIMED) changes.push({ kind, code, path, at: 0 })
  }

  const lines = text.split('\0')
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (line.startsWith('# branch.upstream ')) upstream = after(line, 2)
    const track = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line)
    if (track !== null) {
      toPush = Number(track[1])
      toPull = Number(track[2])
    }
    if (line.startsWith('? ')) {
      counts.untracked += 1
      add('untracked', '?', line.slice(2))
    }
    if (line.startsWith('u ')) {
      counts.conflict += 1
      add('conflict', '!', after(line, 10))
    }
    if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const index = line.charAt(2)
      const work = line.charAt(3)
      // 同一文件既有暂存又有后续修改时两边都计数，总数仍只算一个文件。
      if (index !== '.') counts.staged += 1
      if (work !== '.') counts.edited += 1
      add(
        work !== '.' ? 'edited' : 'staged',
        work !== '.' ? work : index,
        after(line, line.startsWith('2 ') ? 9 : 8),
      )
      // 重命名条目后面紧跟一段原路径，跳过。
      if (line.startsWith('2 ')) i += 1
    }
  }

  return { counts, changes, total, upstream, toPush, toPull }
}

export async function listTrees(run: Run, path: string): Promise<Listed[]> {
  const list = await run(git(path, 'worktree', 'list', '--porcelain', '-z'))
  return list.exitCode === 0 ? parseList(list.stdout) : []
}

async function findBase(run: Run, root: string): Promise<string | null> {
  const remote = await run(
    git(root, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'),
  )
  if (remote.exitCode === 0) return remote.stdout.trim()
  for (const name of ['main', 'master']) {
    const found = await run(
      git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${name}`),
    )
    if (found.exitCode === 0) return name
  }
  return null
}

async function cached(
  run: Run, cache: Cache, argv: string[], signature = '',
): Promise<string> {
  const key = [...argv, signature].join('\0')
  const known = cache.get(key)
  if (known !== undefined) return known
  const ran = await run(argv)
  if (ran.exitCode !== 0) return ''
  if (cache.size > 500) cache.clear()
  cache.set(key, ran.stdout)
  return ran.stdout
}

async function readTree(
  run: Run, modifiedAt: ModifiedAt, cache: Cache, root: string, listed: Listed,
  baseSha: string, others: readonly string[],
): Promise<Omit<Tree, 'name' | 'isMain' | 'isCurrent' | 'parent'>> {
  const { isBare: _, ...rest } = listed
  const hasCommit = /[1-9a-f]/.test(listed.head)
  // 结尾的 -- 不能省：否则 git 先把提交号当文件名去查，路径较深时会报 Filename too long。
  const [status, log, compare] = await Promise.all([
    listed.isMissing
      ? null
      : run(git(listed.path, 'status', '--porcelain=v2', '--branch', '-z')),
    hasCommit
      ? cached(run, cache, git(root, 'log', '-1', '--format=%ct %s', listed.head, '--'))
      : '',
    hasCommit && baseSha !== ''
      ? cached(run, cache, git(
          root, 'rev-list', '--left-right', '--count', `${baseSha}...${listed.head}`, '--',
        ))
      : '',
  ])
  const failed = status !== null && status.exitCode !== 0
  const parsed = parseStatus(status === null || failed ? '' : status.stdout)
  const timed = await Promise.all(parsed.changes.map(async change => {
    const full = `${listed.path}/${change.path}`
    // 嵌在本目录里的其他工作树有自己的一行，不算作本工作树的修改。
    const isNested = change.path.endsWith('/') && others.some(one =>
      `${one}/`.toLowerCase().startsWith(full.toLowerCase()))
    const at = isNested || change.code === 'D'
      ? 0 : await modifiedAt(full, change.path.endsWith('/'))
    return { ...change, at }
  }))
  timed.sort((a, b) => b.at - a.at)
  const newest = timed[0]
  // 改动清单和修改时间都没变时，行数也不会变，直接用缓存。
  const diff = hasCommit && parsed.total > parsed.counts.untracked
    ? await cached(run, cache, git(
        listed.path, 'diff', '--no-ext-diff', '--no-textconv', '--shortstat', 'HEAD', '--',
      ), `${listed.head}${status?.stdout}${timed.map(one => one.at).join()}`)
    : ''
  const [behind, ahead] = compare.trim().split(/\s+/).map(Number)

  return {
    ...rest,
    ...parsed,
    changes: timed.slice(0, MAX_CHANGES),
    editedAt: newest?.at ?? 0,
    editedFile: newest !== undefined && newest.at > 0 ? newest.path : '',
    added: Number(/(\d+) insertion/.exec(diff)?.[1] ?? 0),
    removed: Number(/(\d+) deletion/.exec(diff)?.[1] ?? 0),
    problem: failed ? firstLine(status.stderr) : null,
    ahead: ahead ?? null,
    behind: ahead === undefined ? null : (behind ?? null),
    subject: log.trim().split(' ').slice(1).join(' '),
    committedAt: Number(log.split(' ')[0] || 0) * 1000,
  }
}

const firstLine = (text: string) =>
  text.trim().split('\n')[0]?.trim() || 'git 没有返回说明'

/** 自己的提交里若包含另一个工作树的最新提交，就是从那根枝条上长出来的；取最近的一个。 */
async function findParent(
  run: Run, cache: Cache, root: string, baseSha: string,
  tree: { path: string; head: string; ahead: number | null },
  trees: readonly { path: string; head: string; ahead: number | null }[],
): Promise<string | null> {
  const others = trees.filter(one => one.head !== tree.head && (one.ahead ?? 0) > 0)
  if (baseSha === '' || (tree.ahead ?? 0) < 2 || others.length === 0) return null
  const own = await cached(run, cache, git(
    root, 'rev-list', '--topo-order', '-n', '500', `${baseSha}..${tree.head}`, '--',
  ))
  const hashes = new Set(own.split('\n'))
  const found = others.filter(one => hashes.has(one.head))
    .sort((a, b) => (b.ahead ?? 0) - (a.ahead ?? 0) || a.path.localeCompare(b.path))[0]
  return found?.path ?? null
}

export async function collect(
  run: Run, modifiedAt: ModifiedAt, cache: Cache, path: string, cwd: string,
): Promise<{ snapshot: Snapshot } | { error: string }> {
  const list = await run(git(path, 'worktree', 'list', '--porcelain', '-z'))
  if (list.exitCode !== 0) return { error: firstLine(list.stderr) }

  const all = parseList(list.stdout)
  const root = all[0]?.path
  if (root === undefined) return { error: '没有读到任何工作树' }

  const [base, here] = await Promise.all([
    findBase(run, root),
    run(git(cwd, 'rev-parse', '--show-toplevel')),
  ])
  const baseSha = base === null
    ? ''
    : (await run(git(root, 'rev-parse', '--verify', '--quiet', base)))
        .stdout.trim()
  const current = here.exitCode === 0 ? here.stdout.trim() : ''

  const trees = await Promise.all(
    all.filter(one => !one.isBare).map(async one => ({
      ...(await readTree(
        run, modifiedAt, cache, root, one, baseSha,
        all.filter(other => other !== one).map(other => other.path),
      )),
      name: baseName(one.path),
      isMain: one.path === root,
      isCurrent: current !== '' && samePath(one.path, current),
    })),
  )
  const [parents, tip] = await Promise.all([
    Promise.all(trees.map(one => findParent(run, cache, root, baseSha, one, trees))),
    baseSha === '' ? '' : cached(
      run, cache, git(root, 'log', '-1', '--format=%ct %s', baseSha, '--')),
  ])

  return {
    snapshot: {
      root, name: baseName(root), base, baseHead: baseSha,
      baseSubject: tip.trim().split(' ').slice(1).join(' '),
      baseAt: Number(tip.split(' ')[0] || 0) * 1000,
      trees: trees.map((one, at) => ({ ...one, parent: parents[at] ?? null })),
    },
  }
}

export const labelOf = (tree: Tree) => tree.branch ?? `游离 @${tree.head.slice(0, 7)}`

/** 绝对路径属于哪个工作树：工作树可以嵌套，取最长的匹配。 */
export function treeOf(trees: readonly Tree[], file: string): Tree | undefined {
  const target = normalize(file).toLowerCase()
  return trees
    .filter(one => target.startsWith(`${normalize(one.path).toLowerCase()}/`))
    .sort((a, b) => b.path.length - a.path.length)[0]
}

/** 比较前后两次读数，得出发生了什么。 */
export function compareSnapshots(before: Snapshot, after: Snapshot, now: number): Activity[] {
  if (before.root !== after.root) return []
  const found: Activity[] = []
  const add = (tree: Tree, kind: Activity['kind'], text: string, at = now) =>
    found.push({ at, kind, tree: tree.path, branch: labelOf(tree), text })

  for (const tree of after.trees) {
    const was = before.trees.find(one => one.path === tree.path)
    if (was === undefined) {
      add(tree, 'added', '新建了工作树')
      continue
    }
    if (was.branch !== tree.branch) add(tree, 'switch', `从 ${labelOf(was)} 切换过来`)
    else if (was.head !== tree.head) {
      const isCommit = tree.committedAt >= was.committedAt && tree.committedAt > now - 60_000
      add(tree, isCommit ? 'commit' : 'move', tree.subject)
    }
    if (tree.editedAt > was.editedAt && tree.editedAt > now - 60_000) {
      add(tree, 'edit', tree.editedFile, tree.editedAt)
    }
  }
  for (const tree of before.trees) {
    if (!after.trees.some(one => one.path === tree.path)) add(tree, 'removed', '移除了工作树')
  }
  return found
}

/** 同一工作树连续修改同一文件时合并成一条，只更新时间。 */
export function addActivity(list: readonly Activity[], fresh: readonly Activity[]): Activity[] {
  let all = [...list]
  for (const one of fresh) {
    if (one.kind === 'edit') {
      all = all.filter(old =>
        !(old.kind === 'edit' && old.tree === one.tree && old.text === one.text))
    }
    all.unshift(one)
  }
  return all.sort((a, b) => b.at - a.at).slice(0, MAX_ACTIVITY)
}
