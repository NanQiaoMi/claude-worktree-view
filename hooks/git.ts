import type { Activity, Change, Snapshot, Tree } from '../types'

export type Run = (
  argv: readonly string[],
) => Promise<{ exitCode: number; stdout: string; stderr: string; isStdoutTruncated?: boolean }>

export type Times = {
  /** 文件的修改时间，读不到为 0 */
  file: (path: string) => Promise<number>
  /** 文件夹直接内容各自的修改时间，读不到为空 */
  folder: (path: string) => Promise<readonly { name: string; at: number }[]>
}

/** 与主分支的比较和最近提交只取决于提交号，缓存后每轮刷新只需跑 status。 */
export type Cache = Map<string, string>

const MAX_CHANGES = 40
const MAX_TIMED = 200
/** 每个工作树每轮最多读几个未跟踪的文件夹，免得一次放进大量文件时拖慢刷新 */
export const MAX_FOLDERS = 200
const MAX_ACTIVITY = 20

// --no-optional-locks：后台轮询不抢 index.lock，不会妨碍正在执行的 git 命令。
export const git = (path: string, ...args: string[]) => [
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

/** 未跟踪的文件夹里最近改过的文件；path 相对工作树，读不到时间为 0。 */
type Newest = { path: string; at: number }

// macOS 上文件夹列出的名字可能是拆开的重音符号，git 给的是合并后的。
const sameName = (name: string) => name.normalize('NFC')

/**
 * git status 把未跟踪的文件夹合成一条，这里找出每个文件夹里（含各级子文件夹）最近改过的文件。
 * 有哪些文件由 git 列出，被忽略的不算；时间按文件夹整批读，不逐个文件查。
 */
export async function newestInFolders(
  run: Run, times: Times, root: string, folders: readonly string[],
): Promise<Map<string, Newest>> {
  const found = new Map<string, Newest>()
  if (folders.length === 0) return found
  const listed = await run(git(root, 'ls-files', '--others', '--exclude-standard', '-z'))
  const files = listed.exitCode === 0 ? listed.stdout.split('\0') : []
  // 最后一段要么是空的，要么是输出被截断时不完整的路径。
  files.pop()

  const inside = new Map<string, Set<string>>()
  for (const file of files) {
    // 以 / 结尾的是嵌在里面的另一个仓库，不算这里的改动。
    if (file.endsWith('/')) continue
    const cut = file.lastIndexOf('/') + 1
    const names = inside.get(file.slice(0, cut))
    if (names === undefined) inside.set(file.slice(0, cut), new Set([sameName(file.slice(cut))]))
    else names.add(sameName(file.slice(cut)))
  }

  const wanted = new Set(folders)
  const places: { top: string; folder: string; depth: number; names: Set<string> | null }[] = []
  const seen = new Set<string>()
  for (const [folder, names] of inside) {
    let depth = 0
    for (let end = folder.length; end > 0; end = folder.lastIndexOf('/', end - 2) + 1) {
      const top = folder.slice(0, end)
      if (wanted.has(top)) {
        places.push({ top, folder, depth, names })
        seen.add(top)
        break
      }
      depth += 1
    }
  }
  // 没列出文件的（嵌套的仓库，或 git 没读成）退回只看第一层。
  for (const top of wanted) if (!seen.has(top)) places.push({ top, folder: top, depth: 0, names: null })
  // 超出上限时先保证浅的。
  places.sort((a, b) => a.depth - b.depth)

  const read = places.slice(0, MAX_FOLDERS)
  const entries = await Promise.all(read.map(one => times.folder(`${root}/${one.folder}`)))
  // 全部读完再按固定顺序比较：时间相同时每次都选同一个，面板不会来回重画。
  for (const [i, { top, folder, names }] of read.entries()) {
    for (const one of entries[i] ?? []) {
      if (names !== null && !names.has(sameName(one.name))) continue
      if (one.at > (found.get(top)?.at ?? 0)) {
        found.set(top, { path: names === null ? top : folder + sameName(one.name), at: one.at })
      }
    }
  }
  return found
}

async function readTree(
  run: Run, times: Times, cache: Cache, root: string, listed: Listed,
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
  // 嵌在本目录里的其他工作树有自己的一行，不算作本工作树的修改。
  const isNested = (path: string) => others.some(one =>
    `${one}/`.toLowerCase().startsWith(`${listed.path}/${path}`.toLowerCase()))
  const folders = parsed.changes.map(one => one.path)
    .filter(path => path.endsWith('/') && !isNested(path))
  const newestIn = await newestInFolders(run, times, listed.path, folders)
  const timed = await Promise.all(parsed.changes.map(async change => {
    if (change.path.endsWith('/')) {
      const inner = newestIn.get(change.path)
      return { ...change, at: inner?.at ?? 0, file: inner?.path ?? change.path }
    }
    const at = change.code === 'D' ? 0 : await times.file(`${listed.path}/${change.path}`)
    return { ...change, at, file: change.path }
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
    changes: timed.slice(0, MAX_CHANGES).map(({ file: _, ...change }) => change),
    editedAt: newest?.at ?? 0,
    editedFile: newest !== undefined && newest.at > 0 ? newest.file : '',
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
  run: Run, times: Times, cache: Cache, path: string, cwd: string,
): Promise<{ snapshot: Snapshot } | { error: string }> {
  const list = await run(git(path, 'worktree', 'list', '--porcelain', '-z'))
  if (list.exitCode !== 0) return { error: firstLine(list.stderr) }

  const all = parseList(list.stdout)
  const root = all[0]?.path
  if (root === undefined) return { error: '没有读到任何工作树' }

  const [base, remotes, here] = await Promise.all([
    findBase(run, root),
    run(git(root, 'remote')),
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
        run, times, cache, root, one, baseSha,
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
      remotes: remotes.exitCode === 0 ? remotes.stdout.split(/\r?\n/).filter(Boolean) : [],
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
