const Z = '\0'
const LIST = [
  'worktree D:/仓库 一/app', 'HEAD aaaaaaa1', 'branch refs/heads/main', '',
  'worktree D:/仓库 一/app-fix', 'HEAD bbbbbbb2', 'branch refs/heads/fix/歌词', 'locked', '',
  'worktree D:/仓库 一/lost', 'HEAD ccccccc3', 'detached', 'prunable gone', '', '',
].join(Z)
const DIRTY = [
  '# branch.head fix/歌词', '# branch.upstream origin/fix', '# branch.ab +2 -1',
  '1 M. N... 100644 100644 100644 a b 已 暂存.ts',
  '2 R. N... 100644 100644 100644 a b R100 new.ts', 'old.ts',
  'u UU N... 100644 100644 100644 100644 a b c 冲突.ts',
  '? 新 文件.md', '',
].join(Z)

export const pane = (placement: 'dock' | 'widget') => ({
  plugin: 'worktree-view',
  component: 'Pane',
  requestId: 'worktree-panel',
  props: {
    title: '工作树', isFocused: false, bodyColumns: 56, placement,
    scroll: { offset: 0, bodyRows: 30 }, view: {},
  },
} as const)

let opened = 0
let passed = 0
/** 交给应用自己处理的滚动次数 */
export const passedCount = () => passed
let gate: Promise<void> = Promise.resolve()
let refs = 'v1'
/** 从工作树列表里去掉某个目录，模拟 git worktree remove；传 null 恢复 */
let hidden: string | null = null
export const hideTree = (path: string | null) => { hidden = path }
let later = 0
export const passTime = (ms: number) => { later += ms }
export const moveRefs = () => { refs += '+' }

/** 150 个提交；第 1 个是合并提交，工作树 app-fix 停在第 2 个。 */
const history = (limit: number) => Array.from({ length: Math.min(limit, 150) }, (_, i) => [
  i === 2 ? 'bbbbbbb2' : `c${i}`,
  i === 149 ? '' : i === 0 ? 'c1' : i === 1 ? 'bbbbbbb2 c3' : `c${i + 1}`,
  '1799996400', '作者',
  i === 0 ? 'HEAD -> refs/heads/main, refs/remotes/origin/main, tag: refs/tags/v1' : i === 2 ? 'refs/heads/fix/歌词' : '',
  `提交 ${i}`,
].join('\x1f')).join(Z) + Z

/** gh 的回答；函数可以按需要改写，null 表示没装 */
export const gh: { answer: ((argv: string[]) => { exitCode: number; stdout: string; stderr: string }) | null } = { answer: null }
/** 面板是否开着 */
export const panes = { isOpen: true, isShown: true }
/** 插件存下的内容，最近一次 engine() 的 */
export let saved = new Map<string, unknown>()
/** 主分支和远程差多少 */
export const trunk = { ab: '' }
/** 会话在哪个工作树里 */
export const seat = { at: 'D:/仓库 一/app' }
/** 推送过的分支 */
export const remote = { refs: 'refs/remotes/origin/main m1\nrefs/remotes/origin/fix/歌词 f1\n', ab: '+2 -1' }

export function engine(on: any, isRepo: boolean, projects: Record<string, unknown> = {}) {
  const seen: string[][] = []
  const store = new Map<string, unknown>()
  saved = store
  on('command.register', () => ({ value: { command: 'worktree-panel' } }))
  on('ui.open', () => { opened += 1; panes.isOpen = true; return { value: { isPlaced: true } } })
  on('ui.close', (_: unknown, e: any) => { if (e.id === 'worktree-panel') { panes.isOpen = false } return { value: undefined } })
  on('ui.panes', () => ({ value: panes.isOpen ? [{ id: 'worktree-panel', title: '', isShown: panes.isShown, isFocused: false, isPlaced: true }] : [] }))
  on('ui.message', () => ({}))
  on('clock.sleep', () => ({ value: undefined }))
  on('ui.scroll', (_: unknown, e: any) => {
    if (e.origin?.kind === 'person') { passed += 1; return {} }
    return { value: {} }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('clock.every', () => new Promise(() => {}))
  on('clock.now', () => ({ value: 1_800_000_000_000 + later }))
  on('session.cwd', () => ({ value: isRepo ? seat.at : 'D:/none' }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('env.get', () => ({ value: 'C:/Users/me' }))
  on('fs.read', () => ({ value: JSON.stringify({ projects }) }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false } }))
  on('fs.list', () => ({ value: [] }))
  on('tool.call', async () => { await gate; return { result: {} } })
  on('store.get', (_: unknown, e: any) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: any) => { store.set(e.key, e.value); return { value: undefined } })
  on('process.run', (_: unknown, e: any) => {
    const argv: string[] = [...e.argv]
    seen.push(argv)
    if (argv[0]?.endsWith('gh')) {
      if (gh.answer === null) throw new Error('ENOENT')
      return { value: { ...gh.answer(argv), isStdoutTruncated: false, isStderrTruncated: false } }
    }
    const ok = (stdout: string) =>
      ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const line = argv.slice(4).join(' ')
    if (argv[3] === 'D:/none') {
      return { value: { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (line.startsWith('worktree list')) {
      return ok(LIST.split(Z + Z).filter(one => hidden === null || !one.startsWith(`worktree ${hidden}${Z}`)).join(Z + Z))
    }
    if (line.startsWith('symbolic-ref')) return ok('origin/main\n')
    if (line.startsWith('rev-parse --show-toplevel')) return ok(`${seat.at}\n`)
    if (line.startsWith('rev-parse')) return ok('ddddddd4\n')
    if (line === 'remote') return ok('origin\n')
    if (line.startsWith('remote -v')) return ok('origin\thttps://github.com/me/app.git (fetch)\norigin\thttps://github.com/me/app.git (push)\n')
    if (argv.at(-1) === 'refs/remotes') return ok(remote.refs)
    if (line.startsWith('for-each-ref')) return ok(refs)
    if (line.startsWith('log --topo-order -n')) {
      return ok(history(150).split(Z).filter(Boolean).map(one => {
        const [hash, parents] = one.split('\x1f')
        return `${hash} 1799996400 ${parents}`
      }).join('\n'))
    }
    if (line.startsWith('rev-list --topo-order')) return ok('')
    if (line.startsWith('log --topo-order -z')) return ok(history(Number(argv[argv.indexOf('-n') + 1])))
    if (line.startsWith('show')) return ok([':100644 100644 a b M', 'src/歌词.ts', ':100644 100644 a b R100', 'old.ts', 'new.ts', ''].join(Z))
    if (line.startsWith('log --no-walk')) {
      return ok(argv.filter(one => /^(c\d+|bbbbbbb2)$/.test(one))
        .map(one => `\x1e${one}\x1f${Z}\n:100644 100644 a b M${Z}src/${one}.ts${Z}:100644 100644 a b R090${Z}old.ts${Z}new-${one}.ts${Z}`
          + (argv.includes('--numstat') ? `12\t3\tsrc/${one}.ts${Z}1\t0\t${Z}old.ts${Z}new-${one}.ts${Z}` : '')).join(''))
    }
    if (line.startsWith('log')) return ok('1799996400 修复 歌词\n')
    if (line.startsWith('diff')) return ok(' 2 files changed, 12 insertions(+), 3 deletions(-)\n')
    if (line.startsWith('rev-list')) return ok('46\t3\n')
    if (line.startsWith('status')) return ok(argv[3]?.endsWith('app-fix') ? DIRTY.replace('+2 -1', remote.ab) : `# branch.head main${Z}${trunk.ab === '' ? '' : `# branch.upstream origin/main${Z}# branch.ab ${trunk.ab}${Z}`}`)
    return ok('')
  })
  return seen
}

export const BAND = {
  plugin: 'worktree-view', component: 'AbovePrompt',
  props: {
    hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10,
    bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {},
  },
}

export const start = { cwd: '/', surface: 'desktop', isInteractive: true } as const
export const settle = async () => { for (let i = 0; i < 5000; i += 1) await Promise.resolve() }


/** 让 Claude 的编辑停在进行中，直到调用返回的函数。 */
export function hold() {
  let release = () => {}
  gate = new Promise(done => { release = done })
  return () => release()
}

export const openCount = () => opened
