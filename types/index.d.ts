export type Change = {
  kind: 'staged' | 'edited' | 'untracked' | 'conflict'
  code: string
  path: string
  /** 文件最后修改时间，读不到时为 0 */
  at: number
}

export type Tree = {
  path: string
  name: string
  branch: string | null
  head: string
  isMain: boolean
  isCurrent: boolean
  isLocked: boolean
  isMissing: boolean
  /** git 读取失败时的说明，正常为 null */
  problem: string | null
  counts: { staged: number; edited: number; untracked: number; conflict: number }
  /** 有改动的文件总数，与 git status 的条目数一致 */
  total: number
  /** 最近改过的在前，只保留前若干个 */
  changes: Change[]
  /** 未提交改动里最近一次修改的时间与文件 */
  editedAt: number
  editedFile: string
  /** 相对最近一次提交增删的行数（不含未跟踪文件） */
  added: number
  removed: number
  upstream: string | null
  /** 相对远程跟踪分支；没有跟踪分支时为 null */
  toPush: number | null
  toPull: number | null
  /** 相对默认主分支；无法比较时为 null */
  ahead: number | null
  behind: number | null
  /** 从哪个工作树的分支上长出来（它的路径）；直接从主分支分出时为 null */
  parent: string | null
  subject: string
  committedAt: number
}

export type Snapshot = {
  root: string
  name: string
  base: string | null
  baseHead: string
  baseSubject: string
  baseAt: number
  /** 远程的名字，用来分清跟踪的是远程分支还是另一个本地分支 */
  remotes: string[]
  trees: Tree[]
}

/** 本会话里 Claude 对某个工作树的最近一次写文件 */
export type Touch = { file: string; at: number; isRunning: boolean }

export type Activity = {
  at: number
  kind: 'edit' | 'commit' | 'move' | 'switch' | 'added' | 'removed' | 'pull'
  tree: string
  branch: string
  text: string
}

/** 刚新增、刚移除的工作树，只用来播放动画；移除的保留原来的位置和从它长出的分支 */
export type Moves = {
  came: { path: string; at: number; step: number }[]
  gone: { tree: Tree; index: number; children: string[]; at: number }[]
}

export type Ref = { kind: 'branch' | 'remote' | 'tag'; name: string }

export type Commit = {
  hash: string
  parents: string[]
  at: number
  author: string
  refs: Ref[]
  subject: string
}

export type CommitFile = {
  code: string
  path: string
  /** 增、删的行数；二进制文件没有行数，null 表示没有读到 */
  lines: [added: number, removed: number] | 'binary' | null
}

export type Graph = {
  root: string
  commits: Commit[]
  /** 已经读到最早的提交 */
  isEnd: boolean
  isLoading: boolean
  problem: string | null
}

export type Joint = { row: number; lane: number }

/** 缩略图里的一条枝蔓；行号越小越新 */
export type Strand = {
  tint: number
  lane: number
  from: number
  to: number
  start: Joint | null
  end: Joint | null
}

export type Overview = {
  root: string
  count: number
  /** 提交太多，更早的没有画进来 */
  isCut: boolean
  strands: Strand[]
  heads: Record<string, { row: number; lane: number; tint: number }>
  newestAt: number
  oldestAt: number
  /** 提交密度，从新到旧等分成若干段，0 到 1；提交太少时为空 */
  pace: number[]
}

/** 展开的提交；files 为 null 表示还在读 */
export type OpenCommit = { hash: string; files: CommitFile[] | null; problem: string | null }

/** GitHub 上的一个 PR */
export type Pull = {
  number: number
  title: string
  url: string
  state: 'open' | 'draft' | 'merged' | 'closed'
  /** 没有配置检查时为 null */
  checks: 'pass' | 'fail' | 'wait' | null
  review: 'approved' | 'changes' | 'required' | null
  isConflict: boolean
  /** GitHub 还在计算能否合并 */
  isSettling: boolean
  /** PR 最新的提交号 */
  head: string
}

export type Pulls = {
  root: string
  /** 工作树路径和本地分支名 → GitHub 上的分支名；没推送过的不在里面 */
  branches: Record<string, string>
  byBranch: Record<string, Pull>
  /** 上次成功查到的时间，还没成功过为 0 */
  at: number
  /** 最近一次没查成的原因 */
  problem: string | null
}

export type View =
  | { status: 'loading' }
  | { status: 'empty' }
  | { status: 'error'; repo: string; message: string }
  | { status: 'ready'; snapshot: Snapshot; at: number }

declare module 'claude-code' {
  interface PluginState {
    'worktree-view': {
      view: Shaped<View>
      expanded: Shaped<string | null>
      repos: Shaped<string[]>
      known: Shaped<string[]>
      selected: Shaped<string | null>
      adding: Shaped<boolean>
      touches: Shaped<Record<string, Touch>>
      activity: Shaped<Activity[]>
      moves: Shaped<Moves>
      tab: Shaped<'trees' | 'graph'>
      graph: Shaped<Graph | null>
      openCommit: Shaped<OpenCommit | null>
      overview: Shaped<Overview | null>
      pulls: Shaped<Pulls | null>
      /** 是否联网查询 PR；默认关闭，以本机保存的为准 */
      watching: boolean
      /** 小窗是否显示；这是用户的选择，面板开着时暂时不画不算收起 */
      floating: boolean
      /** 大面板现在开着吗；按钮据此写「打开」还是「关闭」 */
      paneOpen: boolean
      /** 大面板正显示在最前面；这时不画小窗，免得同样的内容出现两遍 */
      paneSeen: boolean
      /** 目录已经丢失的工作树展开了没有 */
      showsLost: boolean
      /** 提交图是否处于「点选看改动」方式；否则是滚轮滚动 */
      picking: boolean
      /** 小窗里两个页面各自滚到第几行 */
      offsets: Shaped<{ trees: number; graph: number }>
    }
  }
}
