import { atom, read, update } from 'claude-code'
import type { ElementTable, RenderElement, EngineInterface, Register, RenderSurface } from 'claude-code'

import type {
  Activity, Commit, CommitFile, Graph, OpenCommit, Overview, Pulls, Snapshot, Touch, Tree, View,
} from '../types'
import {
  addActivity, baseName, collect, compareSnapshots, labelOf, listTrees, normalize, samePath, treeOf,
} from './git'
import type { Cache, Times } from './git'
import { advanceMoves, arrangeWithGone, MOVE_WAITS, NO_MOVES, noteMoves } from './change'
import {
  belowCells, GRAPH_PX, graphWidth, lanesOf, layout, NODE_Y, PAGE, ROW_PX, readFiles, readLog, readManyFiles,
  readSignature, rowCells, rowSvg, tintOf,
} from './graph'
import type { Cell, GraphRow } from './graph'
import { isTrunk, lightOf, othersText, splitTrees, tintsOf, trunkText } from './focus'
import { CELL, fitRows, HEAD_ROWS, miniGraph } from './mini'
import type { Blot, Flow } from './mini'
import type { FloatEvent, FloatProps, FloatRow } from './float'
import { LIMB_NODE, LIMB_PX, limbCells, limbRow, limbSvg, limbWidth, without } from './limbs'
import type { Limb } from './limbs'
import type { LiveFile, LiveProps } from './live'
import {
  marksSvg, OVERVIEW_PX, overviewCells, overviewSvg, readOverview, rippleSvg, rowAt,
} from './overview'
import {
  askArgs, comparePulls, explain, mainRemote, MANY, parseAnswer, pullOf, readPushed, remoteBranches, waitFor,
} from './pulls'
import { GAP, LINE, ROW, SIDE_LINE, TITLE_ROW } from './space'
import { arrowSvg, EVENT, eventSvg, METER, meterSvg } from './trim'
import type { Reach } from './trim'
import { drawRow } from './unfold'
import type { DetailRow } from './unfold'
import { MINI_PX, progressOf, vineAlt, vineBlots, vineCells, vineSvg } from './vine'
import type { Progress } from './vine'
import { CODES, dateOf, REEL_ROWS, reelHeight, reelSvg } from './reel'

const PANE = { id: 'worktree-panel', title: '工作树', columns: 56 } as const
/** 旧版自动打开的整栏面板，升级后要收掉 */
const OLD_PANES = ['worktrees', 'worktree-float']
const FLOAT_COLUMNS = 46
const FLOAT_ROWS = 15
/** 小窗当前放得下几条 */
let floatVisible = 5
/** 终端里提交图最多显示几条：滚轮由插件处理，直接推动列表 */
const MAX_PANEL_ROWS = 14
/** 图形界面里提交图是一块固定窗口：显示几条、每条多高（格），和工作树区差不多大 */
const WINDOW_ROWS = 7
const WINDOW_STEP = 2.4
/** 详情里最多列几个文件，避免把面板撑长 */
const WINDOW_FILES = 5
const EVERY_MS = 1500
const ACTIVE_MS = 45_000
const SHOWN_ACTIVITY = 3
/** 终端里枝干延续线的行数；多出的部分被行高裁掉 */
const RAIL_ROWS = 40
const SHOWN_CHANGES = 12
const WRITERS = new Set(['Edit', 'Write', 'NotebookEdit'])
const READ_ONLY = new Set(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'])

const view = atom({ plugin: 'worktree-view', key: 'view' } as const,
  { status: 'loading' } as View, { shape: 'view-4' })
const expanded = atom({ plugin: 'worktree-view', key: 'expanded' } as const,
  null as string | null, { shape: 'expanded-1' })
const repos = atom({ plugin: 'worktree-view', key: 'repos' } as const,
  [] as string[], { shape: 'repos-1' })
const known = atom({ plugin: 'worktree-view', key: 'known' } as const,
  [] as string[], { shape: 'known-1' })
const selected = atom({ plugin: 'worktree-view', key: 'selected' } as const,
  null as string | null, { shape: 'selected-1' })
const adding = atom({ plugin: 'worktree-view', key: 'adding' } as const,
  false as boolean, { shape: 'adding-1' })
const touches = atom({ plugin: 'worktree-view', key: 'touches' } as const,
  {} as Record<string, Touch>, { shape: 'touches-1' })
const activity = atom({ plugin: 'worktree-view', key: 'activity' } as const,
  [] as Activity[], { shape: 'activity-1' })
const moves = atom({ plugin: 'worktree-view', key: 'moves' } as const,
  NO_MOVES, { shape: 'moves-3' })
const tab = atom({ plugin: 'worktree-view', key: 'tab' } as const,
  'trees' as 'trees' | 'graph', { shape: 'tab-1' })
const graph = atom({ plugin: 'worktree-view', key: 'graph' } as const,
  null as Graph | null, { shape: 'graph-1' })
const openCommit = atom({ plugin: 'worktree-view', key: 'openCommit' } as const,
  null as OpenCommit | null, { shape: 'openCommit-2' })
const overview = atom({ plugin: 'worktree-view', key: 'overview' } as const,
  null as Overview | null, { shape: 'overview-2' })
const pulls = atom({ plugin: 'worktree-view', key: 'pulls' } as const,
  null as Pulls | null, { shape: 'pulls-2' })
const watching = atom({ plugin: 'worktree-view', key: 'watching' } as const, false)
const offsets = atom({ plugin: 'worktree-view', key: 'offsets' } as const,
  { trees: 0, graph: 0 }, { shape: 'offsets-1' })
const showsLost = atom({ plugin: 'worktree-view', key: 'showsLost' } as const, false)
const picking = atom({ plugin: 'worktree-view', key: 'picking' } as const, false)
const floating = atom({ plugin: 'worktree-view', key: 'floating' } as const, true)
const paneOpen = atom({ plugin: 'worktree-view', key: 'paneOpen' } as const, false)
const paneSeen = atom({ plugin: 'worktree-view', key: 'paneSeen' } as const, false)

const FILE_COLOR: Record<string, 'success' | 'error' | 'warning'> = { A: 'success', D: 'error' }

const ACTIVITY_LOOK = {
  edit: { word: '修改', color: 'warning' },
  commit: { word: '提交', color: 'success' },
  move: { word: '移动', color: 'inactive' },
  switch: { word: '切换', color: 'claude' },
  added: { word: '新建', color: 'success' },
  removed: { word: '移除', color: 'error' },
  pull: { word: 'PR', color: 'claude' },
} as const

const CHANGE_COLOR = {
  staged: 'success', edited: 'warning', untracked: 'inactive', conflict: 'error',
} as const

export function ago(from: number, now: number): string {
  if (from === 0) return ''
  const minutes = Math.max(0, Math.floor((now - from) / 60_000))
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`
  if (minutes < 43_200) return `${Math.floor(minutes / 1440)} 天前`
  return `${Math.floor(minutes / 43_200)} 个月前`
}

export type Live = { label: string; file: string; at: number }

/** 工作树是否正在被修改：Claude 正在写文件，或最近 45 秒内有文件变动。 */
export function liveOf(tree: Tree, touch: Touch | undefined, now: number): Live | null {
  // 十分钟上限：会话中途重载时不会永远停在「正在编辑」。
  if (touch?.isRunning && now - touch.at < 600_000) return { label: 'Claude 正在编辑', file: touch.file, at: touch.at }
  const isTouch = touch !== undefined && touch.at >= tree.editedAt - 3000
  const at = Math.max(tree.editedAt, isTouch ? touch.at : 0)
  if (at === 0 || now - at > ACTIVE_MS || tree.total === 0) return null
  return isTouch
    ? { label: 'Claude 刚改过', file: touch.file, at }
    : { label: '正在修改', file: tree.editedFile, at }
}

const isBroken = (tree: Tree) => tree.isMissing || tree.problem !== null || tree.counts.conflict > 0

function syncText(tree: Tree): string {
  if (tree.branch === null) return '游离状态：新提交不属于任何分支'
  if (tree.upstream === null) return '还没有推送到远程'
  if (tree.toPush === null || tree.toPull === null) return `${tree.upstream} 已不存在`
  if (tree.toPush === 0 && tree.toPull === 0) return `已与 ${tree.upstream} 同步`
  const parts = [
    tree.toPush > 0 ? `${tree.toPush} 个提交待推送` : '',
    tree.toPull > 0 ? `${tree.toPull} 个提交待拉取` : '',
  ]
  return `${tree.upstream}：${parts.filter(Boolean).join('，')}`
}

const cache: Cache = new Map()
let isRunning = false
let isStale = false
let hotUntil = 0
/** 各工作树这一轮连续修改累计增删了几行；停下 45 秒后重新计 */
const bursts = new Map<string, { added: number; removed: number; at: number }>()
let ticks = 0
/** 终端用侧栏；其他界面用悬浮小窗，不自动占一栏 */
let isTerminalSession = false
/** 只有桌面应用画得出小窗；其他界面只看面板开没开 */
let hasFloat = false
/** 拖动时位置来得很快：只处理最新的一个 */
let nextMove: number | null = null
let isMoving = false
/** 面板当前高度放得下几条，绘制时更新 */
let panelRows = MAX_PANEL_ROWS
/** 滚轮是不是用来推动提交列表，绘制时更新 */
let isListWheel = false
/** 各块内容上次换成新的一份是什么时候；只在刚出现的一小会儿播放进场动画 */
const entrances = new Map<string, { key: string; at: number }>()
const ENTER_MS = 1400
/** 新提交、新活动的提示显示多久 */
const NEW_MS = 6000

/** 每条领先、落后进度条现在多长、从多长滑过来；没变时起点也不变，图就不会重画 */
const reaches = new Map<string, { from: Reach; to: Reach }>()
function slideOf(key: string, to: Reach): { from: Reach; to: Reach } {
  const had = reaches.get(key)
  if (had !== undefined && had.to.behind === to.behind && had.to.ahead === to.ahead) return had
  const next = { from: had?.to ?? { behind: 0, ahead: 0 }, to }
  reaches.set(key, next)
  return next
}

/** 每根 PR 枝条长到第几步、从哪一步长过来；长完就不再播，之后文字变了也不会重来 */
const climbs = new Map<string, { from: number; to: number; at: number }>()
const CLIMB_MS = 1500
function climbOf(key: string, to: number, now: number): number | null {
  let had = climbs.get(key)
  if (had === undefined || had.to !== to) {
    had = { from: had?.to ?? -1, to, at: now }
    climbs.set(key, had)
  }
  return now - had.at < CLIMB_MS && had.from < to ? had.from : null
}

function isEntering(name: string, key: string, now: number): boolean {
  if (entrances.get(name)?.key !== key) entrances.set(name, { key, at: now })
  return key !== '' && now - (entrances.get(name)?.at ?? 0) < ENTER_MS
}
const stepOf = (tree: Tree, now: View, asked: Pulls | null): Progress | null =>
  now.status === 'ready' ? progressOf(tree, asked, now.snapshot.base, now.snapshot.remotes) : null
/** 一行字说清一个工作树：先写出了什么问题，再写走到哪一步，都没有时写有没有改动 */
const stateOf = (tree: Tree, progress: Progress | null, base: string | null) => tree.isMissing ? '目录已丢失'
  : tree.problem ?? (tree.counts.conflict > 0 ? `冲突 ${tree.counts.conflict}`
    : progress?.text ?? ([
      isTrunk(tree, base) ? trunkText(tree) : '', tree.total > 0 ? `${tree.total} 个未提交` : '',
    ].filter(Boolean).join(' · ') || '✓ 干净'))
const TONES = { go: 'claude', bad: 'error', done: 'success', off: undefined } as const
/** 已经推送、又没开启 PR 状态时没有要做的事，不必强调 */
const toneText = (one: Progress) => one.tone === 'go' && one.stages[one.at]?.state === 'done' ? undefined : TONES[one.tone]

/** 文件名放前面、目录放后面：太长时先省略目录 */
const folderOf = (path: string) => path.slice(0, Math.max(0, path.length - baseName(path).length - 1))
/** 桌面端实际收到了哪些操作，只存次数和尺寸，用来判断滚轮是否可用 */
const probe: Record<string, { times: number; last: Record<string, number> }> = {}
/** 小窗此刻显示几条，滚动时用来算边界 */
let graphSignature = ''
let overviewKey = ''
let isGraphRunning = false
let wantedCommits = PAGE

/** 文件可能在两次读取之间被删掉，读不到就按没有时间处理。 */
const timesOf = ($: EngineInterface): Times => ({
  file: path => $.fs.stat(path).then(one => one.mtimeMs, () => 0),
  folder: path => $.fs.list(path)
    .then(all => all.map(one => ({ name: one.name, at: one.mtimeMs })), () => []),
})

/** 有工作树在改时时间走得细一些，好让「正在修改」按时熄灭；平时一分钟一格。 */
function roundedNow(trees: readonly Tree[], marks: Record<string, Touch>, now: number) {
  const isHot = trees.some(one => liveOf(one, marks[one.path], now - 15_000) !== null)
  if (isHot) hotUntil = now + 60_000
  const step = isHot ? 5000 : 60_000
  return Math.floor(now / step) * step
}

/** 同一个提交上，两次读取之间的行数差就是刚刚改的。 */
export function countBurst(before: Snapshot, after: Snapshot, now: number) {
  if (before.root !== after.root) return bursts
  for (const tree of after.trees) {
    const was = before.trees.find(one => one.path === tree.path)
    const old = bursts.get(tree.path)
    if (old !== undefined && (now - old.at > ACTIVE_MS || was?.head !== tree.head)) bursts.delete(tree.path)
    if (was === undefined || was.head !== tree.head || tree.editedAt <= was.editedAt) continue
    const sum = bursts.get(tree.path) ?? { added: 0, removed: 0, at: now }
    bursts.set(tree.path, {
      added: Math.max(0, sum.added + tree.added - was.added),
      removed: Math.max(0, sum.removed + tree.removed - was.removed), at: now,
    })
  }
  return bursts
}

async function refreshOnce($: EngineInterface) {
  const run = (argv: readonly string[]) => $.process.run(argv, { timeoutMs: 20_000 })
  const [cwd, now, picked, saved, others, shown, marks] = await Promise.all([
    $.session.cwd(), $.clock.now(), read($, selected), read($, repos), read($, known),
    read($, view), read($, touches),
  ])

  let repo = picked ?? cwd
  let found = await collect(run, timesOf($), cache, repo, cwd)
  // 会话不在仓库里时，先退到添加过的仓库，再退到用过的仓库里工作树最多的一个。
  if (picked === null && 'error' in found) {
    const fallback = saved[0] ?? others[0]
    if (fallback === undefined) {
      if (shown.status !== 'empty') await update($, view, (): View => ({ status: 'empty' }))
      return
    }
    repo = fallback
    found = await collect(run, timesOf($), cache, repo, cwd)
  }
  // 刷新途中换了仓库：丢弃这次结果，紧接着的一轮会读新的。
  if ((await read($, selected)) !== picked) return

  const next: View = 'error' in found
    ? { status: 'error', repo, message: found.error }
    : { status: 'ready', snapshot: found.snapshot, at: roundedNow(found.snapshot.trees, marks, now) }
  if (shown.status === 'ready' && next.status === 'ready') {
    const fresh = compareSnapshots(shown.snapshot, next.snapshot, now)
    countBurst(shown.snapshot, next.snapshot, now)
    if (fresh.length > 0) await update($, activity, list => addActivity(list, fresh))
    // 先记下再换内容，移除的那一行才不会先消失一下。
    if (fresh.some(one => one.kind === 'added' || one.kind === 'removed')) {
      await update($, moves, had => noteMoves(advanceMoves(had, now), shown.snapshot, next.snapshot, now))
      void settleMoves($).catch(() => undefined)
    }
  }
  // 内容没变就不写，避免面板无谓重绘。
  if (JSON.stringify(next) !== JSON.stringify(shown)) await update($, view, () => next)
}

/** 动画播完后收掉移除的行，把新增的行换回平常的样子。 */
async function settleMoves($: EngineInterface) {
  for (const ms of MOVE_WAITS) {
    await $.clock.sleep(ms)
    await tidyMoves($)
  }
}

async function tidyMoves($: EngineInterface) {
  const [had, now] = await Promise.all([read($, moves), $.clock.now()])
  // 没有变化就不写，避免多画一次。
  if (advanceMoves(had, now) !== had) await update($, moves, one => advanceMoves(one, now))
}

/** 切到别的标签页、或面板以别的方式关掉时没有通知，随刷新核对一次。 */
async function seePane($: EngineInterface) {
  const mine = (await $.ui.panes()).find(one => one.id === PANE.id)
  const isSeen = mine?.isShown === true
  if ((await read($, paneOpen)) !== (mine !== undefined)) await update($, paneOpen, () => mine !== undefined)
  if ((await read($, paneSeen)) !== isSeen) await update($, paneSeen, () => isSeen)
}

async function refresh($: EngineInterface) {
  if (isRunning) {
    isStale = true
    return
  }
  isRunning = true
  try {
    do {
      isStale = false
      await seePane($)
      await refreshOnce($)
      // 插件中途重载时等待会断掉，这里补上。
      await tidyMoves($)
      await loadGraph($)
      await loadOverview($)
    } while (isStale)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // 插件重载或卸载的瞬间状态已不可写，此时没有可显示的地方，忽略即可。
    await update($, view, (): View => ({ status: 'error', repo: '', message }))
      .catch(() => undefined)
  } finally {
    isRunning = false
  }
}

/** 桌面应用启动的程序常常不带终端里的 PATH，再到常见的安装位置找一遍 */
const GH_PLACES = ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh']
let ghPath: string | null = null
/** PR 查询自己的节奏，与本地刷新互不等待 */
const pace = { isRunning: false, nextAt: 0, failures: 0, pushedAt: 0, refs: '', root: '', asked: '' }

async function runGh($: EngineInterface, args: readonly string[]) {
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE'))
  const places = ghPath !== null ? [ghPath]
    : ['gh', ...(home === undefined ? [] : [`${normalize(home)}/.local/bin/gh`]), ...GH_PLACES]
  for (const place of places) {
    try {
      const ran = await $.process.run([place, ...args], { timeoutMs: 20_000, env: { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } })
      ghPath = place
      return ran
    } catch (error) {
      // 超时说明程序是有的，不必再找别处。
      if (ghPath !== null || /time/i.test(error instanceof Error ? error.message : '')) {
        ghPath = null
        return { exitCode: 1, stdout: '', stderr: '' }
      }
    }
  }
  return null
}

/** 面板或小窗开着、且打开了开关时才查；没到时间、也没有新推送时直接返回。 */
async function loadPulls($: EngineInterface, isForced = false) {
  if (pace.isRunning) return
  pace.isRunning = true
  try {
    // 开关以保存的为准：在别的会话里关掉，这里也立刻停。
    const isOn = (await $.store.get('pulls')) === true
    if (isOn !== (await read($, watching))) await update($, watching, () => isOn)
    if (!isOn) {
      if ((await read($, pulls)) !== null) await update($, pulls, () => null)
      return
    }
    const shown = await read($, view)
    if (shown.status !== 'ready') return
    const isFloating = hasFloat && await read($, floating)
    if (!isFloating && !(await $.ui.panes()).some(one => one.id === PANE.id)) return
    const { root, trees, base } = shown.snapshot
    const now = await $.clock.now()
    const { remotes, refs } = await readPushed(argv => $.process.run(argv, { timeoutMs: 20_000 }), root)
    const isSame = pace.root === root
    if (isSame && pace.refs !== refs) Object.assign(pace, { pushedAt: now, nextAt: 0, failures: 0 })
    if (!isSame) Object.assign(pace, { nextAt: 0, failures: 0, pushedAt: 0 })
    Object.assign(pace, { root, refs })

    const remote = mainRemote(remotes)
    const names = remoteBranches(trees, refs, remotes, base)
    const asked = [...names].join('\n')
    if (asked !== pace.asked) pace.nextAt = 0
    if (!isForced && now < pace.nextAt) return
    pace.asked = asked

    const had = await read($, pulls)
    const old = had?.root === root ? had : null
    const branches = [...new Set(names.values())]
    const save = async (next: Pulls) => {
      // 查询途中可能换了仓库或关掉了开关。
      const still = await read($, view)
      if (still.status !== 'ready' || still.snapshot.root !== root || (await $.store.get('pulls')) !== true) return
      const fresh = comparePulls(old, next, trees, now)
      if (fresh.length > 0) await update($, activity, list => addActivity(list, fresh))
      await update($, pulls, () => next)
    }
    const fail = async (problem: string) => {
      pace.failures += 1
      pace.nextAt = now + waitFor({ pulls: [], failures: pace.failures, pushedAt: 0, remaining: 0, resetAt: 0, now })
      // 留着上次的结果，只说明没查成。
      await save({ root, branches: old?.branches ?? {}, byBranch: old?.byBranch ?? {}, at: old?.at ?? 0, problem })
    }
    const settle = async (byBranch: Pulls['byBranch'], remaining: number, resetAt: number) => {
      pace.failures = 0
      pace.nextAt = now + waitFor({
        pulls: Object.values(byBranch), failures: 0, pushedAt: pace.pushedAt, remaining, resetAt, now,
      })
      await save({ root, branches: Object.fromEntries(names), byBranch, at: now, problem: null })
    }

    if (remote === undefined) return await fail('这个仓库没有 GitHub 远程地址')
    // 没有推送过的分支就没有可查的，不必联网。
    if (branches.length === 0) return await settle({}, Infinity, 0)
    const ran = await runGh($, askArgs(remote, branches))
    if (ran === null) return await fail('没有找到 gh：请先安装 GitHub CLI')
    if (ran.exitCode !== 0) return await fail(explain(ran.stderr))
    let answer
    try {
      const owners = remotes.map(one => one.owner)
      answer = parseAnswer(ran.stdout, branches, owners)
      if (answer.unsure.length > 0) {
        const more = await runGh($, askArgs(remote, answer.unsure, MANY))
        if (more === null || more.exitCode !== 0) return await fail(explain(more?.stderr ?? ''))
        const rest = parseAnswer(more.stdout, answer.unsure, owners, MANY)
        answer = { ...rest, byBranch: { ...answer.byBranch, ...rest.byBranch } }
      }
    } catch {
      return await fail('GitHub 返回的内容读不懂，稍后自动重试')
    }
    await settle(answer.byBranch, answer.remaining, answer.resetAt)
  } finally {
    pace.isRunning = false
  }
}

async function setWatching($: EngineInterface, next: boolean) {
  await $.store.set('pulls', next)
  await update($, watching, () => next)
  if (!next) await update($, pulls, () => null)
  Object.assign(pace, { nextAt: 0, failures: 0 })
  void loadPulls($).catch(() => undefined)
}

/** 提交图只在打开那一页时才读；引用没变、也不要求更多时直接返回。 */
/** 每条提交改了哪些文件；提交不会变，读过就一直可用。null 表示没读到。 */
const filesOf = new Map<string, CommitFile[] | null>()

async function loadFiles($: EngineInterface, root: string, commits: readonly Commit[], from: number) {
  const missing = commits.slice(from, from + REEL_ROWS).map(one => one.hash).filter(one => !filesOf.has(one))
  if (missing.length === 0) return
  if (filesOf.size > 4000) filesOf.clear()
  const ask = (hashes: readonly string[], hasLines: boolean, timeoutMs: number) =>
    readManyFiles(argv => $.process.run(argv, { timeoutMs }), root, hashes, hasLines)
      .catch(() => new Map<string, CommitFile[]>())
  const found = await ask(missing, true, 10_000)
  // 数行数要比较文件内容，改动特别大时可能超时；这时至少保证文件清单读得到。
  const left = missing.filter(one => !found.has(one))
  const rest = await ask(left, false, 30_000)
  for (const hash of missing) filesOf.set(hash, found.get(hash) ?? rest.get(hash) ?? null)
}

async function loadGraph($: EngineInterface, atLeast = PAGE, at?: number) {
  if (isGraphRunning || (await read($, tab)) !== 'graph') return
  const [shown, had] = await Promise.all([read($, view), read($, graph)])
  if (shown.status !== 'ready') return
  isGraphRunning = true
  try {
    const run = (argv: readonly string[]) => $.process.run(argv, { timeoutMs: 30_000 })
    const { root, trees } = shown.snapshot
    const heads = trees.filter(one => /[1-9a-f]/.test(one.head)).map(one => one.head)
    const isSame = had?.root === root
    // 滚轮方式要一次读够一整段，否则图会边滚边变。
    const isReel = !isTerminalSession && !(await read($, picking))
    const from = at ?? (await read($, offsets)).graph
    const least = isReel ? Math.max(atLeast, from + REEL_ROWS + 1) : atLeast
    if (!isSame) wantedCommits = least
    // 重载后模块变量会清零，以已经显示的数量为准，避免列表突然变短。
    else wantedCommits = Math.max(wantedCommits, had.commits.length, least)
    const signature = await readSignature(run, root, heads)
    const needsMore = isSame && had.commits.length < wantedCommits && !had.isEnd
    if (isSame && had.problem === null && signature === graphSignature && !needsMore) return

    if (!isSame || needsMore) {
      await update($, graph, (old): Graph => ({
        root, commits: isSame ? (old?.commits ?? []) : [], isEnd: false,
        isLoading: true, problem: null,
      }))
    }
    const found = await readLog(run, root, heads, wantedCommits)
    // 先读好文件再换图：图每变一次，滚动位置就会回到开头。
    if (isReel && !('error' in found)) await loadFiles($, root, found.commits, from)
    graphSignature = 'error' in found ? '' : signature
    await update($, graph, (old): Graph => 'error' in found
      ? { root, commits: isSame ? (old?.commits ?? []) : [], isEnd: true, isLoading: false, problem: found.error }
      : { root, commits: found.commits, isEnd: found.isEnd, isLoading: false, problem: null })
  } finally {
    isGraphRunning = false
  }
}

async function loadMore($: EngineInterface) {
  const had = await read($, graph)
  if (had === null || had.isEnd || had.isLoading) return
  wantedCommits = had.commits.length + PAGE
  await loadGraph($)
}

/** 缩略图只在面板打开时读，且只在某个工作树或主分支有新提交时重读。 */
async function loadOverview($: EngineInterface) {
  const shown = await read($, view)
  if (shown.status !== 'ready') return
  const { root, trees, baseHead } = shown.snapshot
  const heads = trees.filter(one => /[1-9a-f]/.test(one.head)).map(one => one.head)
  const key = [root, baseHead, ...heads].join()
  if (key === overviewKey) return
  if (!(await read($, floating)) && !(await $.ui.panes()).some(one => one.id === PANE.id)) return
  const run = (argv: readonly string[]) => $.process.run(argv, { timeoutMs: 30_000 })
  const found = await readOverview(run, root, heads)
  if (found === null) return
  overviewKey = key
  await update($, overview, () => found)
}

/** 从缩略图移动：指针所在的提交落在窗口中间。 */
async function jumpTo(
  $: EngineInterface, share: number, width: number, rows: number,
) {
  const map = await read($, overview)
  if (map === null || map.count === 0) return
  await update($, tab, () => 'graph' as const)
  await moveGraph($, rowAt(share, map.count, width) - Math.floor(rows / 2), rows)
}

/** 把提交图移到第几条。先动位置，画面立刻跟手；缺的历史随后补上。 */
async function moveGraph($: EngineInterface, target: number, rows: number) {
  const isReel = !isTerminalSession && !(await read($, picking))
  const reach = isReel ? REEL_ROWS + 1 : rows * 2
  nextMove = target
  if (isMoving) return
  isMoving = true
  try {
    while (nextMove !== null) {
      const wanted: number = nextMove
      nextMove = null
      const [map, had] = await Promise.all([read($, overview), read($, graph)])
      const loaded = had?.commits.length ?? 0
      const total = had?.isEnd ? loaded : Math.max(loaded, map?.count ?? 0)
      const row = Math.max(0, Math.min(total - rows, wanted))
      const settle = async () => {
        const ready = await read($, graph)
        if (isReel && ready !== null) await loadFiles($, ready.root, ready.commits, row)
        await update($, offsets, was => ({ ...was, graph: row }))
      }
      // 列表方式先动位置才跟手；整张图的方式等内容齐了再换。
      if (!isReel) await settle()
      const need = row + reach
      if (had !== null && (had.isEnd || loaded >= need)) {
        if (isReel) await settle()
        continue
      }
      const limit = Math.ceil(need / PAGE) * PAGE
      // 后台刷新正在读历史时本次加载会被跳过，等它结束再继续。
      for (let tries = 0; isGraphRunning && tries < 50; tries += 1) await $.clock.sleep(100)
      wantedCommits = Math.max(limit, loaded)
      await loadGraph($, limit, row)
      if (isReel) await settle()
    }
  } finally {
    isMoving = false
  }
}

/** 滚轮直接推动列表，标题和缩略图留在原处。 */
async function rollPanel($: EngineInterface, by: number) {
  const from = nextMove ?? (await read($, offsets)).graph
  // 一条提交占两行。
  await moveGraph($, from + Math.sign(by) * Math.max(1, Math.round(Math.abs(by) / 2)), panelRows)
}

/** 面板实际画在第几行、一共动过几次：滚轮事件收到了、画面却没动时，靠它分得清 */
const painted = { offset: 0, moves: 0 }
let notedAt = 0

async function note($: EngineInterface, kind: string, last: Record<string, number>) {
  const times = (probe[kind]?.times ?? 0) + 1
  probe[kind] = { times, last }
  // 连着滚时一秒最多存一次。
  const now = await $.clock.now()
  if (times > 1 && now - notedAt < 1000) return
  notedAt = now
  await $.store.set('probe', { ...probe })
}

/** 小窗滚到某一行；提交图接近底部时接着加载。 */
async function scrollTo($: EngineInterface, next: (from: number) => number) {
  const [page, had] = await Promise.all([read($, tab), read($, graph)])
  if (page !== 'graph') return
  const count = had?.commits.length ?? 0
  await update($, offsets, was => ({
    ...was, graph: Math.max(0, Math.min(count - floatVisible, Math.round(next(was.graph)))),
  }))
  if ((await read($, offsets)).graph + floatVisible * 3 >= count) await loadMore($)
}

/** 滚轮方式要一次读够一整段，点选方式只读一页。 */
async function setPicking($: EngineInterface, next: boolean) {
  await update($, picking, () => next)
  await moveGraph($, (await read($, offsets)).graph, panelRows)
}

async function showTab($: EngineInterface, next: 'trees' | 'graph') {
  await update($, tab, () => next)
  await loadGraph($)
}

async function toggleCommit($: EngineInterface, root: string, hash: string) {
  if ((await read($, openCommit))?.hash === hash) {
    await update($, openCommit, () => null)
    return
  }
  await update($, openCommit, (): OpenCommit => ({ hash, files: null, problem: null }))
  const run = (argv: readonly string[]) => $.process.run(argv, { timeoutMs: 20_000 })
  const done: OpenCommit = await readFiles(run, root, hash).then(
    files => ({ hash, files, problem: null }),
    (error: unknown) => ({
      hash, files: [], problem: error instanceof Error ? error.message : String(error),
    }),
  )
  // 读取期间可能已经点开了别的提交。
  await update($, openCommit, now => now?.hash === hash ? done : now)
}

/** 从 Claude Code 的项目记录里只取路径，找出有多个工作树的仓库。 */
async function discover($: EngineInterface) {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  if (home === undefined) return
  const text = await $.fs.read(`${normalize(home)}/.claude.json`)
  const projects: unknown = JSON.parse(text).projects
  if (typeof projects !== 'object' || projects === null) return
  const run = (argv: readonly string[]) => $.process.run(argv, { timeoutMs: 20_000 })
  const listed = await Promise.all(
    Object.keys(projects).slice(0, 60).map(path => listTrees(run, path).catch(() => [])),
  )
  const sizes = new Map<string, number>()
  for (const trees of listed) {
    if (trees[0] !== undefined && trees.length > 1) sizes.set(trees[0].path, trees.length)
  }
  const roots = [...sizes].sort((a, b) => b[1] - a[1]).map(([root]) => root)
  await update($, known, () => roots)
}

/** 只影响显示：失败时忽略，绝不妨碍 Claude 正在执行的编辑。 */
async function mark($: EngineInterface, file: string, isRunning: boolean) {
  try {
    await markOnce($, file, isRunning)
  } catch {
    return
  }
}

async function markOnce($: EngineInterface, file: string, isRunning: boolean) {
  const shown = await read($, view)
  if (shown.status !== 'ready') return
  const tree = treeOf(shown.snapshot.trees, file)
  if (tree === undefined) return
  const at = await $.clock.now()
  const relative = normalize(file).slice(normalize(tree.path).length + 1)
  await update($, touches, all => ({ ...all, [tree.path]: { file: relative, at, isRunning } }))
}

async function open($: EngineInterface) {
  entrances.clear()
  reaches.clear()
  climbs.clear()
  await $.ui.open(PANE)
  await seePane($)
  void refresh($)
}

async function shut($: EngineInterface) {
  await $.ui.close({ id: PANE.id })
  await seePane($)
}

async function toggle($: EngineInterface) {
  if ((await $.ui.panes()).some(one => one.id === PANE.id)) await shut($)
  else await open($)
}

/** 终端打开侧栏，其他界面显示小窗。 */
async function show($: EngineInterface) {
  if (isTerminalSession) return open($)
  await update($, floating, () => true)
  void refresh($)
}

async function select($: EngineInterface, repo: string | null) {
  await update($, selected, () => repo)
  await update($, expanded, () => null)
  await update($, openCommit, () => null)
  await update($, offsets, () => ({ trees: 0, graph: 0 }))
  await update($, view, (): View => ({ status: 'loading' }))
  await refresh($)
}

async function addRepo($: EngineInterface, typed: string): Promise<string | null> {
  const path = normalize(typed)
  if (path === '') return '请输入仓库路径'
  const run = (argv: readonly string[]) => $.process.run(argv, { timeoutMs: 20_000 })
  const found = await collect(run, timesOf($), cache, path, await $.session.cwd())
  if ('error' in found) return `无法添加：${found.error}`
  const { root } = found.snapshot
  const saved = await update($, repos, list =>
    list.some(one => samePath(one, root)) ? list : [...list, root])
  await $.store.set('repos', saved ?? (await read($, repos)))
  await update($, adding, () => false)
  await select($, root)
  return null
}

async function removeRepo($: EngineInterface, root: string) {
  await update($, repos, list => list.filter(one => !samePath(one, root)))
  await $.store.set('repos', await read($, repos))
  await select($, null)
}

/** 相邻的同色字符和空格并成一段，行多时才不会超出一次能画的节点数。 */
function joinCells(list: readonly Cell[]): Cell[] {
  const runs: Cell[] = []
  for (const one of list) {
    const last = runs.at(-1)
    if (last !== undefined && (one.text === ' ' || one.tint === last.tint)) last.text += one.text
    else runs.push({ ...one })
  }
  return runs
}

/** 标签最多占一行的一部分，放不下的收成「+n」，给提交说明留出位置。 */
export function fitLabels<T extends { text: string }>(labels: readonly T[], room: number): T[] {
  const fitted: T[] = []
  let left = Math.max(12, room)
  for (const one of labels.slice(0, 2)) {
    // 全角字符占两格；另留三格给「◆ 」和间隔。
    const isWide = (char: string) => (char.codePointAt(0) ?? 0) > 0x2e7f
    const size = [...one.text].reduce((sum, char) => sum + (isWide(char) ? 2 : 1), 3)
    if (size <= left) {
      fitted.push(one)
      left -= size
      continue
    }
    if (fitted.length === 0) {
      let text = ''
      let used = 4
      for (const char of one.text) {
        used += isWide(char) ? 2 : 1
        if (used > left) break
        text += char
      }
      fitted.push({ ...one, text: `${text}…` })
    }
    break
  }
  return fitted
}

/** VS Code 和手机端没有动画元素，画静态的同款图形。 */
function pulse(
  table: ElementTable, surface: RenderSurface, key: string, size: 'body' | 'caption',
) {
  if (surface === 'terminal' || surface === 'desktop') {
    const { Client } = table as ElementTable<'desktop'>
    return <Client key={key} module="./pulse.tsx" props={{ size }} width={2} />
  }
  const { Text } = table
  return <Text color="claude" size={size}>✻</Text>
}

function liveLine(
  table: ElementTable, surface: RenderSurface, key: string, live: Live, now: number,
  /** 给出工作树时，附上这一轮的行数和其他改过的文件 */
  tree?: Tree, most = 0, isBrief = false,
) {
  const age = Math.max(0, Math.floor((now - live.at) / 1000))
  const file = live.file.length > 44 ? `…${live.file.slice(-43)}` : live.file
  if (surface === 'terminal' || surface === 'desktop') {
    const { Client } = table as ElementTable<'desktop'>
    const burst = tree === undefined ? undefined : bursts.get(tree.path)
    const files = tree === undefined ? [] : tree.changes
      .filter(one => one.path !== live.file && one.at > 0 && now - one.at < ACTIVE_MS).slice(0, most)
      .map((one): LiveFile => ({
        word: CODES[one.code] ?? one.code, path: one.path, age: Math.max(0, Math.floor((now - one.at) / 1000)),
      }))
    const props: LiveProps = {
      label: live.label, age, isBrief, scope: most > 0 ? '本轮' : '',
      // 桌面端只会切掉末尾，写全路径会把文件名切没；完整路径在详情里看。
      file: surface === 'desktop' ? baseName(live.file) : file, added: burst?.added ?? 0, removed: burst?.removed ?? 0, files,
    }
    return (
      <Client key={key} module="./live.tsx" props={props} width="100%"
        height={most > 0 ? (files.length + 1) * ROW : undefined} />
    )
  }
  const { Text } = table
  return <Text size="caption" color="claude" wrap="truncate-end">{live.label} {file}</Text>
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'worktrees',
      description: '打开工作树面板；加「提交图」直接看历史，加仓库路径可切换到该仓库',
    })
    const saved = await $.store.get('repos')
    if (Array.isArray(saved)) {
      const paths = saved.filter((one): one is string => typeof one === 'string')
      await update($, repos, () => paths)
    }
    $.clock.every(EVERY_MS, () => {
      ticks += 1
      // 没人在改时隔一次查一次，少占资源。
      if (ticks % 2 === 0 || Date.now() < hotUntil) void refresh($)
      if (ticks % 2 === 0) void loadPulls($).catch(() => undefined)
    })
    isTerminalSession = e.surface === 'terminal'
    hasFloat = e.surface === 'desktop'
    for (const id of OLD_PANES) void $.ui.close({ id }).catch(() => undefined)
    // 会话中途重载时面板可能一直开着。
    await seePane($)
    void show($).catch(() => undefined)
    // 项目记录读不到时只是少了候选仓库，面板照常可用。
    void discover($).then(() => refresh($), () => undefined)
    return next(e)
  })

  // 点标签页上的 ✕ 关掉时也要记下来。
  on('ui.close', { id: PANE.id }, async ($, e, next) => {
    const done = await next(e)
    await update($, paneOpen, () => false)
    await update($, paneSeen, () => false)
    return done
  })

  on('command.run', { command: 'worktrees' }, async ($, e) => {
    await show($)
    const typed = e.args.trim()
    if (typed === '提交图' || typed === 'graph') {
      await refresh($)
      await showTab($, 'graph')
      return { text: '提交图已打开。' }
    }
    const problem = typed === '' ? null : await addRepo($, typed)
    return { text: problem ?? '工作树面板已打开。' }
  })

  on('tool.call', async ($, e, next) => {
    const input = e as { file_path?: unknown; notebook_path?: unknown }
    const target = WRITERS.has(String(e.tool)) ? (input.file_path ?? input.notebook_path) : null
    if (typeof target === 'string') await mark($, target, true)
    let ran
    try {
      ran = await next(e)
    } finally {
      if (typeof target === 'string') await mark($, target, false)
    }
    if (!READ_ONLY.has(String(e.tool))) void refresh($)
    return ran
  })

  on('ui.message', { element: 'scrub' }, async ($, e, next) => {
    const { share, width } = (e.data ?? {}) as { share?: unknown; width?: unknown }
    if (typeof share === 'number' && typeof width === 'number') {
      void note($, 'map', { share, width }).catch(() => undefined)
      void jumpTo($, share, width, panelRows).catch(() => undefined)
    }
    return next(e)
  })

  on('ui.message', { element: 'roll' }, async ($, e, next) => {
    const { act, offset, row } = (e.data ?? {}) as { act?: unknown; offset?: unknown; row?: unknown }
    const run = async () => {
      if (act === 'move' && typeof offset === 'number') {
        await moveGraph($, offset, panelRows)
        await note($, 'list', { offset })
      }
      if (act === 'pick' && typeof row === 'number') {
        const had = await read($, graph)
        const hash = had?.commits[row]?.hash
        if (had !== null && hash !== undefined) await toggleCommit($, had.root, hash)
      }
    }
    void run().catch(() => undefined)
    return next(e)
  })

  on('ui.message', { element: 'float' }, async ($, e, next) => {
    const { act, offset } = (e.data ?? {}) as { act?: unknown; offset?: unknown }
    const run = async () => {
      if (act === 'trees' || act === 'graph') await showTab($, act)
      if (act === 'hide') await update($, floating, () => false)
      if (act === 'expand') await open($)
      if (act === 'others') {
        await showTab($, 'trees')
        await open($)
      }
      if (act === 'scroll' && typeof offset === 'number') await scrollTo($, () => offset)
      if (act === 'jump' && typeof offset === 'number') {
        if ((await read($, tab)) === 'graph') await moveGraph($, offset, floatVisible)
      }
    }
    void run().catch(() => undefined)
    return next(e)
  })

  // 悬浮卡片只收文字、色块和交互模块，曲线由 mini.ts 描成细色块。
  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    // 面板正显示着同样的内容时不画；关掉面板就回来。
    if (e.surface !== 'desktop' || !(await read($, floating)) || await read($, paneSeen)) return next(e)
    const { Box, Client } = $.ui.resolve(e)
    const width = Math.min(FLOAT_COLUMNS, e.props.floatColumns - 2)
    const height = Math.min(FLOAT_ROWS, Math.floor(e.props.floatRows))
    if (width < 28 || height < 8) return next(e)
    const [now, marks, clock, page, had, map, at, events, asked] = await Promise.all([
      read($, view), read($, touches), $.clock.now(), read($, tab), read($, graph),
      read($, overview), read($, offsets), read($, activity), read($, pulls),
    ])
    const queried = now.status === 'ready' && asked?.root === now.snapshot.root ? asked : null
    const isGraph = page === 'graph'
    const px = (width - 4) * CELL.x
    const trees = now.status === 'ready' ? now.snapshot.trees : []
    const isLive = (tree: Tree) => liveOf(tree, marks[tree.path], clock) !== null
    const base = now.status === 'ready' ? now.snapshot.base : null
    const steps = (tree: Tree) => stepOf(tree, now, queried)
    const { focus, others } = splitTrees(trees, base, isLive)
    const area = height - 2 - HEAD_ROWS
    const progress = focus === null ? null : steps(focus)
    // 主分支没有枝条，同一个位置写和远程差多少。
    const trunk = focus !== null && !isBroken(focus) && isTrunk(focus, base) ? trunkText(focus) : ''
    const step = progress !== null ? { text: progress.text, color: toneText(progress) ?? null }
      : trunk !== '' ? { text: trunk, color: (focus?.toPush ?? 0) > 0 ? 'warning' : null } : null
    // 放不下枝条时只留文字。
    const vineRows = progress !== null && area >= 7 ? MINI_PX / CELL.y : 0
    const textTop = 2.3 + vineRows
    const treeRows = textTop + (step === null ? 0 : 1.2) + (others.length > 0 ? 1.2 : 0)
    const { visible, rowPx } = isGraph ? fitRows(height - 2) : { visible: 1, rowPx: Math.round(treeRows * CELL.y) }
    floatVisible = visible
    const commits = now.status === 'ready' && had?.root === now.snapshot.root ? had.commits : []
    const count = isGraph ? commits.length : focus === null ? 0 : 1
    const from = Math.max(0, Math.min(at[page], count - visible))
    const total = !isGraph || had?.isEnd || map === null || now.status !== 'ready' || map.root !== now.snapshot.root
      ? count : Math.max(map.count, count)
    const busy = trees.filter(isLive)
    const brief = (when: number) => ago(when, clock).replace(/ |前$/g, '').replace('分钟', '分')

    const treePage = () => {
      if (focus === null) return { art: [], flows: [], rows: [] }
      const live = liveOf(focus, marks[focus.path], clock)
      const burst = bursts.get(focus.path)
      const { conflict, staged, edited, untracked } = focus.counts
      const state = [
        conflict > 0 ? `冲突 ${conflict}` : '', staged > 0 ? `暂存 ${staged}` : '',
        edited > 0 ? `修改 ${edited}` : '', untracked > 0 ? `新增 ${untracked}` : '',
      ].filter(Boolean).join(' ')
      const isBad = focus.isMissing || focus.problem !== null || conflict > 0
      const vine = progress === null || vineRows === 0 ? null : vineBlots(progress, tintsOf(trees, base).get(focus.path) ?? 0, px)
      const down = 2.3 * CELL.y
      const row: FloatRow = {
        key: focus.path, left: 0, title: labelOf(focus), side: [focus.isCurrent ? '' : '最近在用', brief(focus.committedAt)].filter(Boolean).join(' · '), isStrong: true, isLive: live !== null,
        age: live === null ? 0 : Math.max(0, Math.floor((clock - live.at) / 1000)),
        live: live === null ? null : {
          file: baseName(live.file) || live.label, added: burst?.added ?? 0, removed: burst?.removed ?? 0,
        },
        note: live !== null ? '' : [
          focus.isMissing ? '目录已丢失' : focus.problem ?? (state || '✓ 干净'), focus.subject,
        ].filter(Boolean).join(' · '),
        noteColor: live !== null ? 'claude' : isBad ? 'error' : focus.total > 0 ? 'warning' : null,
      }
      return {
        art: (vine?.art ?? []).map(([x, y, w, h, color]): Blot => [x, y + down, w, h, color]), rows: [row],
        // 有人在改时，光点沿枝条流向现在这一步。
        flows: vine === null || live === null ? [] : [{
          path: vine.flow.path.map(([x, y]): [number, number] => [x, y + down]),
          at: [vine.flow.at[0], vine.flow.at[1] + down] as [number, number],
        }],
      }
    }
    const commitPage = () => {
      const lines = layout(commits.slice(0, from + visible + 1)).slice(from)
      const shown = commits.slice(from, from + visible)
      const heads = shown.map(commit => trees.some(one => one.head === commit.hash))
      const { blots, left, spots } = miniGraph(lines, heads.map(one => one ? 'tree' : 'none'), px, rowPx)
      const rows = shown.map((commit, index): FloatRow => ({
        key: commit.hash, left: left / CELL.x, title: commit.subject || '（无说明）', side: brief(commit.at),
        note: '', noteColor: null, isLive: false, age: 0, isStrong: heads[index] ?? false, live: null,
      }))
      // 正在修改的工作树停在哪条提交上，哪条的节点就跟着呼吸。
      const flows = shown.flatMap((commit, index): Flow[] => {
        const spot = spots[index]
        return spot !== undefined && busy.some(one => one.head === commit.hash) ? [{ path: [], at: spot }] : []
      })
      return { art: blots, flows, rows }
    }
    const drawn = isGraph ? commitPage() : treePage()
    // 放不满时，剩下的地方显示最近活动。
    const spare = isGraph || count === 0 ? 0 : Math.max(0, Math.floor((area - count * rowPx / CELL.y - 0.4) / 1.15))
    const recent = events.filter(one => trees.some(tree => tree.path === one.tree) || one.kind === 'removed')
      .slice(0, spare).map((one): FloatEvent => ({
        ...ACTIVITY_LOOK[one.kind], branch: one.branch, side: brief(one.at),
        text: one.kind === 'edit' ? baseName(one.text) : one.text,
      }))
    const props: FloatProps = {
      ...drawn, page, cell: { ...CELL }, rowHeight: rowPx / CELL.y, head: HEAD_ROWS,
      pad: isGraph ? (rowPx / CELL.y - 1) / 2 : 0.1,
      step: isGraph || step === null ? null : { ...step, top: +textTop.toFixed(2) },
      others: isGraph || others.length === 0 ? null : {
        text: othersText(others, isLive, steps), top: +(textTop + (step === null ? 0 : 1.2)).toFixed(2),
      },
      hint: now.status === 'empty' ? '还没有选择仓库，点「面板」添加'
        : now.status === 'error' ? `读取失败：${now.message}` : count === 0 ? had?.problem ?? '正在读取…' : '',
      offset: from, count, total, visible, area, recent, busy: busy.length,
    }
    return (
      <Box width={0}>
        <Box
          position="absolute" anchor="above" bottom={0} right={0}
          width={width} height={height} paddingX={1}
          borderStyle="round" borderColor="promptBorder" backgroundColor="inverseText"
        >
          <Client key="float" module="./float.tsx" props={props} width="100%" height={height - 2} />
        </Box>
      </Box>
    )
  })

  on('ui.scroll', { component: 'Pane', requestId: PANE.id }, async ($, e, next) => {
    if (e.origin.kind !== 'person') return next(e)
    // 桌面端每滚一下都等这里答复：不归插件管的先放行，中间不等任何东西。
    if (!isListWheel) {
      const done = await next(e)
      void note($, 'wheel', {
        by: e.by, offset: e.offset, bodyRows: e.bodyRows, contentRows: e.contentRows, isKept: 'deny' in done ? 1 : 0,
        drawn: painted.offset, moves: painted.moves,
      }).catch(() => undefined)
      return done
    }
    // 展开了文件详情时内容会高过面板：先滚完它，到头再推动列表。
    const isAtEdge = e.by > 0 ? e.offset + e.bodyRows >= e.contentRows : e.offset <= 0
    if (!isAtEdge) return next(e)
    void rollPanel($, e.by).catch(() => undefined)
    return {}
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const [now, marks, clock, page, isShown, isOpen, asked, isSeen] = await Promise.all([
      read($, view), read($, touches), $.clock.now(), read($, tab), read($, floating),
      read($, paneOpen), read($, pulls), read($, paneSeen),
    ])
    // 小窗自身也能点和拖；这里再放一份，随时可用。
    const isFloat = e.surface === 'desktop' && isShown && !isSeen && now.status === 'ready'
    const controls = (
      <Box gap="xs" flexShrink={0}>
        {isFloat && (
          <Button key="band-tab" plain dimColor label={page === 'graph' ? '看分支' : '看提交图'}
            onPress={() => showTab($, page === 'graph' ? 'trees' : 'graph')} />
        )}
        {isFloat && page === 'graph' && (
          <Button key="band-up" plain dimColor label="▲"
            onPress={() => scrollTo($, from => from - floatVisible + 1)} />
        )}
        {isFloat && page === 'graph' && (
          <Button key="band-down" plain dimColor label="▼"
            onPress={() => scrollTo($, from => from + floatVisible - 1)} />
        )}
        {e.surface === 'desktop' && !isSeen && (
          <Button key="band-float" label={isShown ? '收起小窗' : '显示小窗'}
            onPress={() => update($, floating, was => !was)} />
        )}
        <Button key="open-pane" label={isOpen ? '关闭面板' : '打开面板'}
          onPress={() => toggle($)} />
      </Box>
    )
    const trees = now.status === 'ready' ? now.snapshot.trees : []
    const [hot, ...more] = trees
      .map(tree => ({ tree, live: liveOf(tree, marks[tree.path], clock) }))
      .filter((one): one is { tree: Tree; live: Live } => one.live !== null)
      .sort((a, b) => b.live.at - a.live.at)
    if (hot !== undefined) {
      return (
        <Box alignItems="center" justifyContent="space-between" gap="sm">
          <Box alignItems="center" gap="sm" flexShrink={1} minWidth={0}>
            {pulse($.ui.resolve(e), e.surface, 'band-pulse', 'caption')}
            <Box flexShrink={1} minWidth={0}>
              <Text size="caption" weight="semibold" wrap="truncate-end">{labelOf(hot.tree)}</Text>
            </Box>
            {liveLine($.ui.resolve(e), e.surface, 'band-live', hot.live, clock)}
            {more.length > 0 && (
              <Box flexShrink={0}>
                <Text size="caption" dimColor tabular>另有 {more.length} 个在改</Text>
              </Box>
            )}
          </Box>
          {controls}
        </Box>
      )
    }
    // 只写当前分支和它走到哪一步；宽度不够时省略文字，不会压到右边的按钮。
    const queried = now.status === 'ready' && asked?.root === now.snapshot.root ? asked : null
    const base = now.status === 'ready' ? now.snapshot.base : null
    const { focus } = splitTrees(trees, base, () => false)
    const progress = focus === null ? null : stepOf(focus, now, queried)
    const state = focus === null ? '' : stateOf(focus, progress, base)
    // 「已推送」说的是提交；还有没提交的改动时要一起写出来。
    const unsaved = focus === null || focus.total === 0 || isBroken(focus) || state.includes('未提交') ? '' : ` · ${focus.total} 个未提交`
    return (
      <Box alignItems="center" justifyContent="space-between" gap="sm">
        <Box alignItems="center" gap="sm" flexShrink={1} minWidth={0} overflow="hidden">
          {focus !== null && <Box flexShrink={0}><Text size="caption" color={lightOf(focus, progress, base)}>●</Text></Box>}
          <Box flexShrink={1} minWidth={0}>
            <Text size="caption" tabular wrap="truncate-end">
              {focus !== null ? <Text weight="medium">{labelOf(focus)}</Text>
                : <Text dimColor>{now.status === 'loading' ? '正在读取工作树…'
                  : now.status === 'error' ? '工作树读取失败' : '工作树：还没有选择仓库'}</Text>}
              {focus !== null && <Text dimColor>{'  '}{focus.isCurrent ? '' : '最近在用 · '}{state}{unsaved}</Text>}
            </Text>
          </Box>
        </Box>
        {controls}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE.id }, async ($, e) => {
    const { Box, Text, Button, Input, Link, Select } = $.ui.resolve(e)
    const { Client } = $.ui.resolve(e) as ElementTable<'desktop'>
    const [now, openPath, saved, others, picked, isAdding, marks, events, clock,
      openTab, history, opened, map, at, isPicking, shifts, asked, isWatching, isLostShown] = await Promise.all([
      read($, view), read($, expanded), read($, repos), read($, known),
      read($, selected), read($, adding), read($, touches), read($, activity), $.clock.now(),
      read($, tab), read($, graph), read($, openCommit),
      read($, overview), read($, offsets), read($, picking), read($, moves),
      read($, pulls), read($, watching), read($, showsLost),
    ])
    const queried = now.status === 'ready' && asked?.root === now.snapshot.root ? asked : null
    if (painted.offset !== e.props.scroll.offset) Object.assign(painted, { offset: e.props.scroll.offset, moves: painted.moves + 1 })
    const isTerminal = e.surface === 'terminal'
    isListWheel = openTab === 'graph' && (e.surface !== 'desktop' || isPicking)
    const trees = now.status === 'ready' ? now.snapshot.trees : []
    const dirty = trees.filter(one => one.total > 0).length
    const widest = Math.max(1, ...trees.map(one => Math.max(one.ahead ?? 0, one.behind ?? 0)))

    const table = $.ui.resolve(e)
    const cells = (list: readonly Cell[]) => (
      <Text>{joinCells(list).map(one => <Text color={tintOf(one.tint)}>{one.text}</Text>)}</Text>
    )
    const lives = new Map(trees.map(one => [one.path, liveOf(one, marks[one.path], clock)]))
    const hot = trees.filter(one => lives.get(one.path) != null).length
    const base = now.status === 'ready' ? now.snapshot.base : null
    const isLive = (tree: Tree) => lives.get(tree.path) != null
    const steps = (tree: Tree) => stepOf(tree, now, queried)
    const { focus, others: rest } = splitTrees(trees, base, isLive)
    const tints = tintsOf(trees, base)

    const drawing = e.surface === 'terminal' ? null : $.ui.resolve(e) as ElementTable<'desktop'>
    /** 撑出固定行高，让文字中线与左侧图形的节点对齐。 */
    const strut = (height: number) => drawing && (
      <Box flexShrink={0}>
        <drawing.Svg
          source={`<svg xmlns="http://www.w3.org/2000/svg" width="1" height="${height}"/>`}
          alt="间隔" width={1} height={height}
        />
      </Box>
    )

    /** 说明文字的一行：高度固定、文字居中，各处行距就一样。终端本来就是一格一行。 */
    const textRow = (inside: RenderElement) => isTerminal ? inside : (
      <Box height={ROW} flexShrink={0} flexDirection="column" justifyContent="center">{inside}</Box>
    )

    // 终端里除列表外约占 8 行，每条 2 行。
    panelRows = !isTerminal ? WINDOW_ROWS
      : Math.max(5, Math.min(MAX_PANEL_ROWS, Math.floor((e.props.scroll.bodyRows - 8) / 2)))
    const panelFrom = (total: number) => Math.max(0, Math.min(at.graph, total - panelRows))

    const mapWidth = (columns: number) => Math.round(Math.max(200, Math.min(900, columns * 8.3)))
    const thumbnail = (columns: number) => {
      if (map === null || now.status !== 'ready' || map.root !== now.snapshot.root) return null
      const spots = trees.map(one => ({
        hash: one.head, isLive: lives.get(one.path) != null, isCurrent: one.isCurrent,
      }))
      const range = openTab !== 'graph' || history?.root !== map.root ? null
        : { from: panelFrom(map.count), to: panelFrom(map.count) + panelRows }
      const edgeOf = (when: number) => isTerminal ? ago(when, clock) : dateOf(when).slice(0, 10)
      const caption = (
        <Box justifyContent="space-between" gap={GAP.item}>
          <Text size="caption" dimColor tabular>{edgeOf(map.oldestAt)}</Text>
          <Text size="caption" dimColor tabular>
            {map.isCut ? '最近 ' : ''}{map.count} 个提交
          </Text>
          <Text size="caption" dimColor tabular>{edgeOf(map.newestAt)}</Text>
        </Box>
      )
      if (drawing === null) {
        const { bars, marks: pins } = overviewCells(map, columns, spots)
        return <Box flexDirection="column">{cells(bars)}{cells(pins)}{caption}</Box>
      }
      const width = mapWidth(columns)
      const isNewMap = isEntering('map', map.root, clock)
      return (
        <Box flexDirection="column" alignSelf="flex-start">
          <Box position="relative" overflow="hidden">
            <drawing.Svg
              source={overviewSvg(map, width, [], null, OVERVIEW_PX, isNewMap)}
              alt={`全部历史的缩略图，标出 ${trees.length} 个工作树的位置`}
              width={width} height={OVERVIEW_PX}
            />
            <Box position="absolute" top={0} left={0}>
              <drawing.Svg source={marksSvg(map, width, spots, range, isNewMap)} alt=""
                width={width} height={OVERVIEW_PX} />
            </Box>
            {e.surface === 'desktop' && (
              <Box position="absolute" top={0} left={0} right={0} bottom={0} overflow="hidden">
                {/* 桌面端按内容定高，写 100% 只会剩一行；给足行数，多出的裁掉。 */}
                <Client key="scrub" module="./scrub.tsx" props={{ width, isLazy: false }} width="100%" height={6} />
              </Box>
            )}
          </Box>
          {caption}
        </Box>
      )
    }

    const summary = (
      <Text size="caption" dimColor tabular wrap="truncate-end">
        {hot > 0 && e.props.bodyColumns < 44 ? '' : dirty === 0 ? '全部干净' : `${dirty} 个有改动`}
        {hot > 0 && <Text color="claude">{e.props.bodyColumns < 44 ? '' : ' · '}{hot} 个正在修改</Text>}
      </Text>
    )

    type Chip = { text: string; color?: 'success' | 'warning' | 'error' }
    const chipsOf = (tree: Tree, room: number): Chip[] => {
      if (tree.isMissing) return [{ text: '目录已丢失', color: 'error' }]
      if (tree.problem !== null) return [{ text: tree.problem, color: 'error' }]
      if (tree.total === 0) return [{ text: '✓ 干净', color: 'success' }]
      const { conflict, staged, edited, untracked } = tree.counts
      const all: Chip[] = [
        ...(conflict > 0 ? [{ text: `冲突 ${conflict}`, color: 'error' as const }] : []),
        ...(staged > 0 ? [{ text: `暂存 ${staged}`, color: 'success' as const }] : []),
        ...(edited > 0 ? [{ text: `修改 ${edited}`, color: 'warning' as const }] : []),
        ...(untracked > 0 ? [{ text: `新增 ${untracked}` }] : []),
      ]
      // 一个汉字占两格；增删行数只在放得下时显示，保证状态始终是一行。
      const used = all.reduce((sum, one) => sum + one.text.length + 4, 0)
      const size = `+${tree.added}  −${tree.removed}`.length
      if (used + size <= room) {
        if (tree.added > 0) all.push({ text: `+${tree.added}`, color: 'success' })
        if (tree.removed > 0) all.push({ text: `−${tree.removed}`, color: 'error' })
      }
      return all
    }
    const chips = (tree: Tree, room: number) => (
      <Text size="caption" tabular wrap="truncate-end">
        {chipsOf(tree, room).map((one, at) => (
          <Text color={one.color} dimColor={one.color === undefined}>
            {at > 0 ? '  ' : ''}{one.text}
          </Text>
        ))}
      </Text>
    )

    const labelsOf = (commit: Commit) => {
      const here = trees.filter(one => one.head === commit.hash)
      // 有工作树的分支排最前，其余按本地、标签、远程的顺序。
      const rank = { branch: 1, tag: 2, remote: 3 } as const
      const labels = [
        ...here.filter(one => one.branch === null).map(one => ({
          text: `${one.name}（游离）`, tree: one, order: 0, isQuiet: false,
        })),
        ...commit.refs.map(one => {
          const owner = one.kind === 'branch' ? here.find(tree => tree.branch === one.name) : undefined
          return {
            text: one.kind === 'tag' ? `#${one.name}` : one.name, tree: owner,
            order: owner === undefined ? rank[one.kind] : 0, isQuiet: one.kind === 'remote',
          }
        }),
      ].sort((a, b) => a.order - b.order)
      const mark: 'none' | 'tree' | 'current' = here.some(one => one.isCurrent) ? 'current'
        : here.length > 0 ? 'tree' : 'none'
      return { labels, mark }
    }

    /** 第二行：分支标签，或者没有标签时的作者。 */
    const commitNote = (commit: Commit, tint: number, room: number) => {
      const { labels } = labelsOf(commit)
      const shown = fitLabels(labels, room)
      if (shown.length === 0) {
        return <Text size="caption" dimColor wrap="truncate-end">{commit.author}</Text>
      }
      return (
        <Box gap={GAP.item} alignItems="center">
          {shown.map(one => (
            <Box flexShrink={0} gap={GAP.tight} alignItems="center">
              {one.tree !== undefined && lives.get(one.tree.path) != null
                && <Text size="caption" color="claude">✻</Text>}
              <Text
                size="caption" weight="medium" dimColor={one.isQuiet}
                color={one.tree?.isCurrent ? 'claude' : one.isQuiet ? undefined : tintOf(tint)}
              >
                {one.tree !== undefined ? '◆ ' : ''}{one.text}
              </Text>
            </Box>
          ))}
          {labels.length > shown.length && (
            <Text size="caption" dimColor>+{labels.length - shown.length}</Text>
          )}
        </Box>
      )
    }

    /** 比行高的图形，由所在的行裁到正好；占位决定宽度。 */
    const art = (source: string, width: number, height: number, alt: string) => drawing && (
      <Box flexShrink={0} position="relative" overflow="hidden">
        <drawing.Svg
          source={`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${NODE_Y * 2}"/>`}
          alt="间隔" width={width} height={NODE_Y * 2}
        />
        <Box position="absolute" top={0} left={0}>
          <drawing.Svg source={source} alt={alt} width={width} height={height} />
        </Box>
      </Box>
    )

    const addField = (
      <Input
        key="add-path"
        placeholder="粘贴仓库路径，回车添加"
        submitLabel="添加"
        onSubmit={async value => {
          const problem = await addRepo($, value)
          if (problem !== null) $.ui.toast(problem)
        }}
      />
    )

    /** 以中线为主分支：左侧是落后，右侧是领先，长度在各工作树间可比。 */
    const meter = (tree: Tree, isBrief: boolean) => {
      if (tree.ahead === null || tree.behind === null) return null
      // 主分支已经写明和远程差多少，不再画一遍。
      if (isTrunk(tree, base) && trunkText(tree) !== '') return null
      if (tree.ahead === 0 && tree.behind === 0) {
        return <Text size="caption" dimColor>与 {base} 持平</Text>
      }
      const sizeOf = (count: number) =>
        count === 0 ? 0 : Math.max(8, Math.round((count / widest) * 100))
      const bar = (count: number, color: 'inactive' | 'success') => {
        const size = sizeOf(count)
        return (
          <Box
            width={5}
            height={isTerminal ? 1 : LINE.bar}
            backgroundColor="promptBorder"
            justifyContent={color === 'inactive' ? 'flex-end' : 'flex-start'}
          >
            {size > 0 && <Box width={`${size}%`} height="100%" backgroundColor={color} />}
          </Box>
        )
      }
      const slide = slideOf(tree.path, { behind: sizeOf(tree.behind), ahead: sizeOf(tree.ahead) })
      return (
        <Box alignItems="center" gap={GAP.tight} flexShrink={0}>
          <Text size="caption" tabular dimColor>↓{tree.behind}</Text>
          {/* 地方窄时只留数字，改动的文件数才放得下。 */}
          {isBrief ? null : drawing !== null ? (
            <drawing.Svg source={meterSvg(slide.to, slide.from)}
              width={METER.width} height={METER.height}
              alt={`落后 ${tree.behind} 个提交，领先 ${tree.ahead} 个提交`} />
          ) : e.surface === 'terminal' ? (
            <Client
              key={`meter:${tree.path}`} module="./meter.tsx"
              width={11} height={1}
              props={{ behind: sizeOf(tree.behind), ahead: sizeOf(tree.ahead), isTerminal }}
            />
          ) : (
            <Box alignItems="center" gap={GAP.tight}>
              {bar(tree.behind, 'inactive')}
              {bar(tree.ahead, 'success')}
            </Box>
          )}
          <Text size="caption" tabular dimColor={tree.ahead === 0}
            color={tree.ahead > 0 ? 'success' : undefined}>↑{tree.ahead}</Text>
        </Box>
      )
    }

    /** 文件名在前、目录调淡在后。 */
    const fileName = (path: string) => (
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text size="caption" mono wrap="truncate-end">
          {baseName(path)}{folderOf(path) !== '' && <Text dimColor>{'  '}{folderOf(path)}</Text>}
        </Text>
      </Box>
    )

    const detailRows = (tree: Tree): DetailRow[] => {
      const note = (text: string, added = 0, removed = 0): DetailRow => ({ kind: 'note', text, added, removed })
      const parent = tree.parent === null ? undefined : trees.find(one => one.path === tree.parent) ?? tree
      return [
        note(syncText(tree), tree.added, tree.removed),
        ...(parent === undefined ? [] : [note(`从 ${labelOf(parent)} 的提交上继续`)]),
        ...tree.changes.slice(0, SHOWN_CHANGES).map((one): DetailRow => ({
          kind: 'file', word: CODES[one.code] ?? one.code, tone: CHANGE_COLOR[one.kind],
          name: baseName(one.path), folder: folderOf(one.path), side: ago(one.at, clock),
          isHot: one.at > 0 && clock - one.at < ACTIVE_MS,
        })),
        ...(tree.total > SHOWN_CHANGES ? [note(`还有 ${tree.total - SHOWN_CHANGES} 个文件`)] : []),
      ]
    }

    const details = (tree: Tree) => {
      const rows = detailRows(tree)
      return (
      <Box paddingTop={GAP.tight} gap={GAP.item} alignItems="stretch">
      {/* 左侧细线把展开的内容归到这个工作树名下。 */}
      {drawing !== null && <Box width={SIDE_LINE} flexShrink={0} backgroundColor="promptBorder" />}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        {/* 桌面端各行依次淡入，其他界面直接显示。 */}
        {e.surface === 'desktop' ? (
          <Client key={`unfold:${tree.path}`} module="./unfold.tsx" props={{ rows, isCut: tree.total > SHOWN_CHANGES }} width="100%" />
        ) : rows.map(one => textRow(drawRow($.ui.resolve(e) as ElementTable<'desktop'>, one)))}
        <Box alignItems="center" justifyContent="space-between" gap={GAP.item} paddingTop={GAP.tight}>
          <Box flexShrink={1} minWidth={0}>
            <Text size="caption" mono dimColor wrap="truncate-start">{tree.path}</Text>
          </Box>
          <Box flexShrink={0}><Button
            key={`copy:${tree.path}`}
            label="复制路径"
            onPress={async press => {
              await $.ui.copy({ text: tree.path, surface: press.surface })
              $.ui.toast('路径已复制')
            }}
          /></Box>
        </Box>
      </Box>
      </Box>
      )
    }

    // 只有桌面端能播放新增和移除的过渡。
    const isShifting = e.surface === 'desktop'
    const gone = isShifting ? shifts.gone.filter(one => !trees.some(tree => tree.path === one.tree.path)) : []
    const cameStep = (path: string) => isShifting
      ? shifts.came.find(one => one.path === path)?.step ?? null : null

    const noteOf = (tree: Tree) => [ago(tree.committedAt, clock), tree.subject].filter(Boolean).join(' · ')

    /** 从主干长出、合并时汇回主干的枝条；每一步的说明写在图里，终端画不下才另外写。 */
    const vineOf = (tree: Tree, progress: Progress, depth: number) => {
      const tint = tints.get(tree.path) ?? 0
      if (drawing === null) {
        return (
          <Text size="caption" tabular wrap="truncate-end">
            {vineCells(progress).map(one => (
              <Text dimColor={one.ink === 'quiet'} color={one.ink === 'quiet' ? undefined
                : one.ink === 'error' ? 'error' : tintOf(one.ink === 'trunk' ? 0 : tint)}>{one.text}</Text>
            ))}
            {'  '}<Text color={toneText(progress)} dimColor={toneText(progress) === undefined}>{progress.text}</Text>
          </Text>
        )
      }
      // 右边留一点余量，图不会被裁掉。
      const room = Math.round(Math.max(200, Math.min(460, e.props.bodyColumns * 8.3 - 8 - limbWidth(depth))))
      const vine = vineSvg(progress, tint, room, climbOf(tree.path, progress.at, clock))
      return (
        <Box overflow="hidden">
          <drawing.Svg source={vine.source} alt={vineAlt(progress)} width={vine.width} height={vine.height} />
        </Box>
      )
    }

    /** 联网查询的开关。查得顺利时只占顶部那一行的右边；没开启或没查成时要说明，单独写一行。 */
    const pullSwitch = (isBrief: boolean) => {
      const when = queried === null || queried.at === 0 ? '' : ago(queried.at, clock)
      const isStale = queried !== null && queried.problem !== null
      const text = !isWatching ? 'GitHub PR 状态：未开启。开启后用本机的 gh 联网查询'
        : isStale ? `GitHub PR：${queried.problem}${when === '' ? '' : `（显示的是${when}的结果）`}`
          : when === '' ? 'PR 正在查询…' : `PR ${when}更新`
      return (
        <Box alignItems="center" justifyContent="space-between" gap={GAP.item} flexShrink={isBrief ? 0 : undefined}>
          <Box flexShrink={1} minWidth={0}>
            <Text size="caption" dimColor={!isStale} color={isStale ? 'warning' : undefined} wrap="truncate-end">{text}</Text>
          </Box>
          <Box flexShrink={0}>
            <Button key="pulls-switch" plain dimColor label={isWatching ? '停用' : '开启'}
              onPress={() => setWatching($, !isWatching)} />
          </Box>
        </Box>
      )
    }

    const isTight = e.props.bodyColumns < 44
    const isShort = (depth: number) => e.props.bodyColumns - depth * 3 < 46
    const tagsOf = (tree: Tree) => (
      <Box gap={GAP.item} flexShrink={0}>
        {(cameStep(tree.path) ?? 0) > 0 && <Text size="caption" color="success">新建</Text>}
        {tree.isCurrent && <Text size="caption" color="claude">{isTight ? '当前' : '当前会话'}</Text>}
        {tree.path === focus?.path && !tree.isCurrent && <Text size="caption" dimColor>最近在用</Text>}
        {!isTight && tree.isLocked && <Text size="caption" dimColor>已锁定</Text>}
      </Box>
    )
    const toggleOf = (tree: Tree) => {
      const isExpanded = openPath === tree.path
      return (
        <Box flexShrink={0}>
          <Button key={`toggle:${tree.path}`} plain dimColor label={isExpanded ? '收起' : '详情'}
            onPress={() => update($, expanded, was => was === tree.path ? null : tree.path)}>
            {drawing !== null && e.surface === 'desktop' ? (
              <Box padding={GAP.tight}>
                <drawing.Svg source={arrowSvg(isExpanded)} alt={isExpanded ? '收起' : '详情'} width={16} height={16} />
              </Box>
            ) : undefined}
          </Button>
        </Box>
      )
    }
    /** 说明、改动、PR、进度图和详情；当前分支一直显示，其他分支点开才有 */
    const body = (tree: Tree, depth: number) => {
      const progress = steps(tree)
      const pull = pullOf(queried, tree)
      return (
        <Box flexDirection="column">
          {textRow(<Text size="caption" dimColor wrap="truncate-end">{noteOf(tree)}</Text>)}
          {textRow(<Box alignItems="center" justifyContent="space-between" gap={GAP.item}>
            <Box flexShrink={1} minWidth={0}>{chips(tree, e.props.bodyColumns - depth * 3 - (isShort(depth) ? 12 : 30))}</Box>
            {meter(tree, isShort(depth))}
          </Box>)}
          {pull !== null && textRow(
            <Text size="caption" wrap="truncate-end">
              <Link href={pull.url} label={`PR ${pull.number}`} />{'  '}<Text dimColor>{pull.title}</Text>
            </Text>,
          )}
          {progress !== null ? vineOf(tree, progress, depth) : isTrunk(tree, base) && !tree.isMissing && tree.problem === null && textRow(
            <Text size="caption" dimColor wrap="truncate-end">
              主分支{trunkText(tree) !== '' && ' · '}
              <Text color={(tree.toPush ?? 0) > 0 ? 'warning' : undefined}>{trunkText(tree)}</Text>
            </Text>,
          )}
          {openPath === tree.path && details(tree)}
        </Box>
      )
    }

    /** 左侧的枝干。图形比行高长，由所在的行裁到正好，因此展开时线也不会断。 */
    const isGrowing = isEntering('limbs', openTab === 'trees' && now.status === 'ready' ? now.snapshot.root : '', clock)
    const branchArt = (limb: Limb, live: Live | null, order: number, shift: 'in' | 'out' | null = null) => {
      const { tree } = limb
      if (drawing === null) {
        const { first, rest: below } = limbCells(limb, tree === null || tree.isMain ? '◆' : '●')
        return (
          <Box flexDirection="column" position="relative" overflow="hidden" width={limb.depth * 3 + 2} flexShrink={0}>
            {live === null ? cells(first) : (
              <Box>
                {limb.depth > 0 && cells(first.slice(0, limb.depth * 3))}
                {pulse(table, e.surface, `limb:${tree?.path}`, 'body')}
              </Box>
            )}
            {!limb.isLast && (
              <Box position="absolute" top={1} left={0} flexDirection="column">
                {Array.from({ length: RAIL_ROWS }, () => cells(below))}
              </Box>
            )}
          </Box>
        )
      }
      const width = limbWidth(limb.depth)
      // 移除的一行要能收起来，高度只由右边的文字决定。
      const height = shift === 'out' ? 1 : limbRow(limb.isLast)
      return (
        <Box flexShrink={0} position="relative" overflow="hidden">
          <drawing.Svg source={`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`}
            alt="间隔" width={width} height={height} />
          <Box position="absolute" top={0} left={0}>
            <drawing.Svg
              source={limbSvg(limb, {
                isLive: live !== null, isCurrent: tree?.isCurrent ?? false,
                order: isGrowing ? Math.min(order, 8) : null,
                isNew: tree !== null && events.some(one =>
                  one.kind === 'commit' && one.tree === tree.path && clock - one.at < NEW_MS),
                shift, health: tree !== null && isBroken(tree) ? 'bad' : 'good',
              })}
              alt={limb.depth === 0 ? '主干' : `第 ${limb.depth} 级分支`} width={width} height={LIMB_PX}
            />
          </Box>
        </Box>
      )
    }

    /** 枝干图里的一个分支：图形、名字、走到哪一步，下面是最近提交；终端地方小，只写第一行。 */
    const limbRowOf = (limb: Limb, order: number) => {
      const { tree } = limb
      if (tree === null) {
        // 主分支没有对应的工作树时，也画出主干的起点。
        return (
          <Box key="trunk" gap={GAP.item} alignItems="stretch" overflow="hidden">
            {branchArt(limb, null, order)}
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Box alignItems="center" gap={GAP.item}>
                <Text weight="semibold" wrap="truncate-end">{base}</Text>
                <Text size="caption" dimColor>主分支</Text>
                {strut(LIMB_NODE * 2)}
              </Box>
              {!isTerminal && now.status === 'ready' && textRow(<Text size="caption" dimColor wrap="truncate-end">
                {[ago(now.snapshot.baseAt, clock), now.snapshot.baseSubject].filter(Boolean).join(' · ')}
              </Text>)}
            </Box>
          </Box>
        )
      }
      if (gone.some(one => one.tree.path === tree.path)) {
        return (
          <Box key={`gone:${tree.path}`} gap={GAP.item} alignItems="stretch" overflow="hidden">
            {branchArt(limb, null, order, 'out')}
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Client key={`out:${tree.path}`} module="./shift.tsx" width="100%"
                props={{ kind: 'out', title: labelOf(tree), note: noteOf(tree) }} />
            </Box>
          </Box>
        )
      }
      const step = cameStep(tree.path)
      const live = lives.get(tree.path) ?? null
      const progress = steps(tree)
      const isBad = isBroken(tree)
      // 改接过的是新的一份，要按路径认。
      const isFocus = tree.path === focus?.path
      const isOpen = isFocus || openPath === tree.path
      return (
        <Box key={tree.path} gap={GAP.item} alignItems="stretch" overflow="hidden">
          {branchArt(limb, live, order, step !== null && step < 2 && live === null && !isGrowing ? 'in' : null)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            {step === 0 && !isOpen ? (
              <Client key={`in:${tree.path}`} module="./shift.tsx" width="100%" height={TITLE_ROW + ROW}
                props={{ kind: 'in', title: labelOf(tree), note: noteOf(tree) }} />
            ) : (
              <Box alignItems="center" justifyContent="space-between" gap={GAP.item}>
                <Box alignItems="center" gap={GAP.item} flexGrow={1} flexShrink={1} minWidth={0}>
                  <Box flexShrink={1} minWidth={0}>
                    <Text wrap="truncate-end" weight={isTerminal && !isFocus ? undefined : 'semibold'}
                      color={live !== null || isFocus ? 'claude' : undefined}>{labelOf(tree)}</Text>
                  </Box>
                  {tagsOf(tree)}
                  {/* 撑高的放在最后：放在前面会多出一段间隔，名字就和下面的字对不齐。 */}
                  {strut(LIMB_NODE * 2)}
                </Box>
                <Box alignItems="center" gap={GAP.item} flexShrink={0}>
                  {!isOpen && (
                    <Text size="caption" tabular color={isBad ? 'error' : progress === null ? undefined : toneText(progress)}
                      dimColor={!isBad && (progress === null || toneText(progress) === undefined)}>{stateOf(tree, progress, base)}</Text>
                  )}
                  {toggleOf(tree)}
                </Box>
              </Box>
            )}
            {/* 没展开的，正在改时第二行换成实时信息，高度不变。 */}
            {live !== null ? liveLine(table, e.surface, `live:${tree.path}`, live, clock, tree, isFocus && !isTerminal ? 3 : 0, isTight)
              : !isTerminal && !isOpen && step !== 0 && noteOf(tree) !== ''
                && textRow(<Text size="caption" dimColor wrap="truncate-end">{noteOf(tree)}</Text>)}
            {isOpen && <Box paddingBottom={isTerminal ? 1 : GAP.item}>{body(tree, limb.depth)}</Box>}
          </Box>
        </Box>
      )
    }

    // 目录已经不在的帮不上忙，收成一行；突出的那个和主干始终留着。
    const lost = trees.filter(one => one.isMissing && one !== focus && !isTrunk(one, base) && !(base === null && one === trees[0]))
    const isQuiet = isWatching && (queried === null || queried.problem === null)
    /** 竖着的枝干图：所有分支都在上面，看得出谁从谁分出来；当前分支的进度挂在它自己下面 */
    const treeBlock = () => (
      <Box flexDirection="column">
        <Box alignItems="center" justifyContent="space-between" gap={GAP.item} paddingBottom={isTerminal ? 0 : GAP.tight}>
          <Box flexShrink={1} minWidth={0}>
            <Text size="caption" dimColor tabular wrap="truncate-end">{rest.length > 0 ? othersText(rest, isLive, steps) : '只有这一个分支'}</Text>
          </Box>
          {isQuiet && pullSwitch(true)}
        </Box>
        {!isQuiet && pullSwitch(false)}
        {arrangeWithGone(isLostShown ? trees : without(trees, lost), base,
          gone.filter(one => isLostShown || !one.tree.isMissing), focus?.path ?? null).map(limbRowOf)}
        {lost.length > 0 && (
          <Box alignItems="center" justifyContent="space-between" gap={GAP.item}>
            <Box flexShrink={1} minWidth={0}>
              <Text size="caption" dimColor tabular wrap="truncate-end">{lost.length} 个工作树的目录已丢失</Text>
            </Box>
            <Box flexShrink={0}>
              <Button key="lost" plain dimColor label={isLostShown ? '收起' : '展开'}
                onPress={() => update($, showsLost, was => !was)} />
            </Box>
          </Box>
        )}
      </Box>
    )

    const recent = events
      .filter(one => trees.length > 0 && (one.kind === 'removed' || lives.has(one.tree)))
      .slice(0, SHOWN_ACTIVITY)
    const eventRow = (one: Activity, at: number) => (
      <Box key={`event:${one.at}:${one.kind}:${one.tree}`} gap={GAP.item} alignItems="center">
        {drawing !== null && (
          <Box flexShrink={0}><drawing.Svg alt="" width={EVENT.width} height={EVENT.height}
            source={eventSvg(one.kind, one.at, at === 0, at === recent.length - 1, clock - one.at < NEW_MS)} /></Box>
        )}
        <Box flexShrink={0}>
          <Text size="caption" color={ACTIVITY_LOOK[one.kind].color}>
            {ACTIVITY_LOOK[one.kind].word}
          </Text>
        </Box>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text size="caption" wrap="truncate-end">
            <Text dimColor>{one.branch}</Text>{'  '}{one.kind === 'edit' ? baseName(one.text) : one.text}
            {one.kind === 'edit' && folderOf(one.text) !== '' && <Text dimColor>{'  '}{folderOf(one.text)}</Text>}
          </Text>
        </Box>
        <Box flexShrink={0}><Text size="caption" dimColor tabular>{ago(one.at, clock)}</Text></Box>
      </Box>
    )

    /** 桌面端的提交图是固定窗口：详情放在窗口下方，不撑开列表。 */
    const isWindow = e.surface === 'desktop'
    const commitDetail = (commit: Commit, most: number) => {
      const files = opened?.files ?? []
      return (
        <Box flexDirection="column" paddingBottom={isTerminal ? 0 : GAP.item}>
          <Box alignItems="center" justifyContent="space-between" gap={GAP.item}>
            <Box flexShrink={1} minWidth={0}><Text size="caption" dimColor wrap="truncate-end">
              {commit.hash.slice(0, 10)} · {commit.author}
              {commit.parents.length > 1 ? ' · 合并提交' : ''}
            </Text></Box>
            <Box flexShrink={0}><Button key={`copy:${commit.hash}`} label="复制提交号" onPress={async copied => {
              await $.ui.copy({ text: commit.hash, surface: copied.surface })
              $.ui.toast('提交号已复制')
            }} /></Box>
          </Box>
          {files.length === 0 && (
            <Text size="caption" dimColor color={opened?.problem === null ? undefined : 'error'}
              wrap="truncate-end">
              {opened?.problem ?? (opened?.files === null ? '正在读取改动…' : '没有文件改动')}
            </Text>
          )}
          {files.slice(0, most).map(one => textRow(
            <Box gap={GAP.item} alignItems="center">
              <Box width={2} flexShrink={0}>
                <Text size="caption" mono color={FILE_COLOR[one.code] ?? 'warning'}>{CODES[one.code] ?? one.code}</Text>
              </Box>
              {fileName(one.path)}
            </Box>,
          ))}
          {files.length > most && textRow(
            <Text size="caption" dimColor tabular>
              还有 {files.length - most}{files.length >= 200 ? '+' : ''} 个文件
            </Text>,
          )}
          {isTerminal && <Text> </Text>}
        </Box>
      )
    }

    const commitRow = (
      commit: Commit, line: GraphRow, next: GraphRow | undefined, lanes: number, root: string,
    ) => {
      const { mark } = labelsOf(commit)
      const isOpen = opened?.hash === commit.hash
      const head = (
        <Box flexDirection="column" width="100%">
          <Box gap={GAP.item} alignItems="center">
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text weight="medium" wrap="truncate-end" color={isOpen ? 'claude' : undefined}>
                {commit.subject || '（无说明）'}
              </Text>
            </Box>
            <Box flexShrink={0}>
              <Text size="caption" dimColor tabular>{ago(commit.at, clock)}</Text>
            </Box>
            {strut(NODE_Y * 2)}
          </Box>
          <Box alignItems="center">
            {strut(ROW_PX - NODE_Y * 2)}
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              {commitNote(commit, line.tint, (e.props.bodyColumns - lanes * 3) * 0.8)}
            </Box>
          </Box>
        </Box>
      )
      const isCard = e.surface === 'terminal'
      const press = () => toggleCommit($, root, commit.hash)

      return (
        <Box key={commit.hash} gap={GAP.item} alignItems="stretch" overflow="hidden" flexShrink={0}
          height={isWindow ? WINDOW_STEP : undefined}>
          {drawing === null ? (
            <Box flexDirection="column" position="relative" overflow="hidden"
              width={lanes * 2} flexShrink={0}>
              {cells(rowCells(line, lanes, mark === 'none' ? '●' : '◆'))}
              <Box position="absolute" top={1} left={0} flexDirection="column">
                {Array.from({ length: isOpen ? RAIL_ROWS : 1 }, () => cells(belowCells(line, lanes)))}
              </Box>
            </Box>
          ) : art(rowSvg(line, next, lanes, mark), graphWidth(lanes), GRAPH_PX,
            commit.parents.length > 1 ? '合并提交' : '提交')}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            {isWindow ? head : isCard ? (
              <Button key={`commit:${commit.hash}`} plain label={commit.subject || commit.hash} onPress={press}>
                {head}
              </Button>
            ) : (
              <Box alignItems="center" gap={GAP.item}>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>{head}</Box>
                <Button key={`commit:${commit.hash}`} plain dimColor
                  label={isOpen ? '收起' : '详情'} onPress={press} />
              </Box>
            )}
            {isOpen && !isWindow && commitDetail(commit, SHOWN_CHANGES)}
          </Box>
        </Box>
      )
    }

    /** 桌面端默认的提交图：整段画成一张图，由浏览器自己滚。还没读够时为 null。 */
    const reelOf = (columns: number) => {
      if (!isWindow || isPicking || openTab !== 'graph' || now.status !== 'ready') return null
      if (map === null || map.root !== now.snapshot.root || history?.root !== map.root) return null
      const total = history.isEnd ? history.commits.length : Math.max(history.commits.length, map.count)
      const from = panelFrom(total)
      const until = Math.min(total, from + REEL_ROWS)
      if (history.commits.length < until) return null
      const lines = layout(history.commits.slice(0, until + 1))
      const rows = history.commits.slice(from, until).flatMap((commit, index) => {
        const line = lines[from + index]
        if (line === undefined) return []
        const { labels, mark } = labelsOf(commit)
        return [{ commit, line, mark, labels: labels.map(one => one.text), files: filesOf.get(commit.hash) ?? null }]
      })
      const width = mapWidth(columns)
      const height = reelHeight(e.props.scroll.bodyRows)
      // 不画「正在修改」的动画：图一变，滚动位置就会回到开头。
      const spots = trees.map(one => ({ hash: one.head, isLive: false, isCurrent: one.isCurrent }))
      return { ...reelSvg(map, width, height, spots, from, rows, lines[until], total), width, height, from, total, map }
    }
    const reel = reelOf(e.props.bodyColumns)

    const liveTrees = trees.filter(one => lives.get(one.path) != null)
    const reelPage = () => {
      const [busy] = liveTrees
      const busyLive = busy === undefined ? null : lives.get(busy.path) ?? null
      if (reel === null || drawing === null || e.surface !== 'desktop') return null
      return (
        <Box flexDirection="column" gap={GAP.item}>
          <Box position="relative" overflow="hidden" alignSelf="flex-start">
            <drawing.Svg source={reel.source} isInteractive width={reel.width} height={reel.height}
              alt={`提交图，第 ${reel.from + 1} 到 ${reel.from + reel.count} 条，滚轮滚动`} />
            {/* 实时光圈单独一层：下面那张图一变，滚动位置就会丢。 */}
            <Box position="absolute" top={0} left={0}>
              <drawing.Svg width={reel.width} height={OVERVIEW_PX}
                source={rippleSvg(reel.map, reel.width, liveTrees.map(one => one.head))}
                alt={liveTrees.length > 0 ? `正在修改：${liveTrees.map(labelOf).join('、')}` : '没有正在修改的工作树'} />
            </Box>
            <Box position="absolute" top={0} left={0} right={0} height={OVERVIEW_PX / 20} overflow="hidden">
              <Client key="scrub" module="./scrub.tsx" props={{ width: reel.width, isLazy: true }}
                width="100%" height={OVERVIEW_PX / 20} />
            </Box>
          </Box>
          <Box alignItems="center" justifyContent="space-between" gap={GAP.item}>
            <Box flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden">
              {/* 有人在改时这里换成实时信息，不另占一行，图的高度才不会变。 */}
              {busy !== undefined && busyLive !== null ? liveLine(table, e.surface, 'reel-live', {
                ...busyLive, label: labelOf(busy), file: baseName(busyLive.file),
              }, clock, busy, 0, e.props.bodyColumns < 50) : <Text size="caption" dimColor tabular wrap="truncate-end">
                第 {reel.from + 1}–{reel.from + reel.count} 条
                {e.props.bodyColumns >= 50 ? ' · 指向看改动，点击固定' : ''}
              </Text>}
            </Box>
            <Box gap={GAP.tight} flexShrink={0}>
              {reel.from > 0 && (
                <Button key="newest" dimColor label="最新" onPress={() => moveGraph($, 0, panelRows)} />
              )}
              {reel.from + reel.count < reel.total && (
                <Button key="more" dimColor label="更早"
                  onPress={() => moveGraph($, reel.from + reel.count - 1, panelRows)} />
              )}
              <Button key="pick-mode" dimColor label="完整列表" onPress={() => setPicking($, true)} />
            </Box>
          </Box>
        </Box>
      )
    }

    const graphPage = () => {
      if (reel !== null) return reelPage()
      if (now.status !== 'ready') return null
      if (isWindow && !isPicking && history?.problem == null) return <Text dimColor>正在读取提交…</Text>
      const { root } = now.snapshot
      const commits = history?.root === root ? history.commits : []
      const isEnd = history?.root === root && history.isEnd
      const total = isEnd ? commits.length : Math.max(commits.length, map?.root === root ? map.count : 0)
      const from = panelFrom(total)
      const shown = commits.slice(from, from + panelRows)
      const lines = layout(commits.slice(0, from + panelRows + 1))
      const lanes = lanesOf(lines.slice(from, from + panelRows))
      const pickedAt = opened === null ? -1 : commits.findIndex(one => one.hash === opened.hash)
      const chosen = isWindow ? commits[pickedAt] : undefined
      const missing = Math.min(panelRows, Math.max(0, total - from)) - shown.length
      return (
        <Box flexDirection="column" gap={GAP.item}>
          <Box position="relative" overflow="hidden" flexDirection="column"
            height={isWindow ? panelRows * WINDOW_STEP : undefined}>
            <Box flexDirection="column" paddingLeft={isWindow ? 1 : 0} paddingRight={isWindow ? 2 : 0}>
              {shown.map((one, index) => {
                const line = lines[from + index]
                return line === undefined ? null
                  : commitRow(one, line, lines[from + index + 1], lanes, root)
              })}
              {/* 历史还没读到时先占住位置，长度不跳动。 */}
              {drawing !== null && !isWindow && Array.from({ length: missing }, () => strut(ROW_PX))}
            </Box>
            {e.surface === 'desktop' && (
              <Box position="absolute" top={0} left={0} right={0} height={panelRows * WINDOW_STEP}>
                <Client key="roll" module="./roll.tsx" width="100%" height={panelRows * WINDOW_STEP}
                  props={{
                    rows: panelRows, step: WINDOW_STEP, offset: from, total,
                    picked: pickedAt >= from && pickedAt < from + panelRows ? pickedAt - from : null,
                  }} />
              </Box>
            )}
          </Box>
          {history?.problem != null && (
            <Text size="caption" color="error">{history.problem}</Text>
          )}
          <Box alignItems="center" justifyContent="space-between" gap={GAP.item}>
            <Text size="caption" dimColor tabular>
              {shown.length === 0 ? '正在读取提交…'
                : `第 ${from + 1}–${from + shown.length} 条，共 ${total} 条`}
            </Text>
            <Box gap={GAP.tight}>
              {from > 0 && (
                <Button key="newest" dimColor label="最新" onPress={() => moveGraph($, 0, panelRows)} />
              )}
              {from > 0 && (
                <Button key="newer" dimColor label="较新"
                  onPress={() => moveGraph($, from - panelRows + 1, panelRows)} />
              )}
              {isWindow && isPicking && (
                <Button key="pick-mode" dimColor label="返回滚动" onPress={() => setPicking($, false)} />
              )}
              {from + panelRows < total && (
                <Button key="more" dimColor label="更早"
                  onPress={() => moveGraph($, from + panelRows - 1, panelRows)} />
              )}
            </Box>
          </Box>
          {chosen !== undefined && (
            <Box flexDirection="column" gap={GAP.tight}>
              <Box width="100%" height={LINE.thin} backgroundColor="promptBorder" />
              <Text weight="medium" wrap="truncate-end">{chosen.subject || '（无说明）'}</Text>
              {commitDetail(chosen, WINDOW_FILES)}
            </Box>
          )}
          {isWindow && chosen === undefined && (
            <Text size="caption" dimColor>
              按住列表上下拖，或拖右侧滑块、上方缩略图；点一条看改动，之后可用方向键
            </Text>
          )}
        </Box>
      )
    }

    const choices = [...saved, ...others.filter(one => !saved.some(own => samePath(own, one)))]
    const canRemove = picked !== null && saved.some(one => samePath(one, picked))
    const name = now.status === 'ready' ? now.snapshot.name
      : now.status === 'error' && now.repo !== '' ? baseName(now.repo) : '工作树'

    /** 图形界面用没有底色的小图标，其他界面用文字。 */
    const tool = (key: string, label: string, path: string, press: () => unknown) => {
      if (drawing === null || e.surface !== 'desktop') {
        return <Button key={key} dimColor label={label} onPress={() => { void press() }} />
      }
      return (
        <Button key={key} plain label={label} onPress={() => { void press() }}>
          <Box padding={GAP.tight}>
            <drawing.Svg
              source={`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#8A8A85" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`}
              alt={label} width={16} height={16}
            />
          </Box>
        </Button>
      )
    }

    /** 下划线式页签：选中的加粗并带一条橙线。 */
    const tabButton = (page: 'trees' | 'graph', label: string, count: number | null) => {
      const isOn = openTab === page
      if (e.surface !== 'desktop') {
        return (
          <Button key={`tab-${page}`} label={label} variant={isOn ? 'primary' : 'secondary'}
            onPress={() => showTab($, page)} />
        )
      }
      // 下划线放在按钮外面：悬停时的圆角底色只包住文字，不会和它叠在一起。
      return (
        <Box flexDirection="column" gap={GAP.tight} flexShrink={0}>
          <Button key={`tab-${page}`} plain label={label} onPress={() => showTab($, page)}>
            <Box gap={GAP.tight} alignItems="flex-end" paddingX={GAP.item} height={TITLE_ROW}>
              <Text weight={isOn ? 'semibold' : 'regular'} dimColor={!isOn}>{label}</Text>
              {count !== null && <Box paddingBottom={LINE.thin}><Text size="caption" dimColor tabular>{count}</Text></Box>}
            </Box>
          </Button>
          <Box width="100%" height={LINE.bold} overflow="hidden">
            <Client key={`line-${page}`} module="./underline.tsx" width="100%" height={1}
              props={{ isOn, side: page === 'trees' ? 'right' : 'left' }} />
          </Box>
        </Box>
      )
    }

    const header = (
      <Box flexDirection="column" gap={GAP.item}>
        <Box alignItems="center" justifyContent="space-between" gap={GAP.item}>
          <Box flexShrink={1} minWidth={0}>
            {choices.length > 0 ? (
              <Select
                key="repo"
                value={picked ?? ''}
                options={[
                  { value: '', label: picked === null ? `${name}（自动）` : '自动（跟随会话）' },
                  ...choices.map(one => ({ value: one, label: baseName(one) })),
                ]}
                onSelect={value => select($, value === '' ? null : value)}
              />
            ) : (
              <Text size="heading" weight="semibold" wrap="truncate-end">{name}</Text>
            )}
          </Box>
          <Box gap={GAP.tight} flexShrink={0} alignItems="center">
            {canRemove && tool('remove', '移除', 'M3 8H13', () => removeRepo($, picked))}
            {now.status !== 'empty' && tool('add', isAdding ? '取消' : '添加仓库',
              isAdding ? 'M4 4L12 12M12 4L4 12' : 'M8 3V13M3 8H13',
              () => update($, adding, was => !was))}
            {tool('refresh', '刷新', 'M13 8A5 5 0 1 1 11.4 4.4M13 2.5V5.2H10.3', () => {
              void loadPulls($, true).catch(() => undefined)
              return refresh($)
            })}
            <Button key="close-pane" dimColor label={isTight ? '关闭' : '关闭面板'} onPress={() => shut($)} />
          </Box>
        </Box>
        {isAdding && now.status !== 'empty' && addField}
        {now.status === 'ready' && (
          <Box flexDirection="column">
            <Box alignItems={isWindow ? 'flex-start' : 'center'} justifyContent="space-between" gap={GAP.item}>
              <Box gap={GAP.tight} flexShrink={0}>
                {tabButton('trees', '当前分支', null)}
                {tabButton('graph', '提交图', map?.root === now.snapshot.root ? map.count : null)}
              </Box>
              <Box flexShrink={1} minWidth={0} height={isWindow ? TITLE_ROW : undefined} alignItems="flex-end"
                paddingBottom={isWindow ? LINE.thin : 0}>
                {openTab === 'graph' && hot > 0 && isWindow && pulse(table, e.surface, 'summary-pulse', 'caption')}
                {openTab === 'graph' && summary}
              </Box>
            </Box>
            {!isTerminal && <Box width="100%" height={LINE.thin} backgroundColor="promptBorder" />}
          </Box>
        )}
      </Box>
    )

    return (
      <Box flexDirection="column" gap={GAP.block}>
        {header}
        {now.status === 'loading' && <Text dimColor>正在读取工作树…</Text>}
        {now.status === 'empty' && (
          <Box flexDirection="column" gap={GAP.item}>
            <Text dimColor>当前会话不在 Git 仓库里。添加一个仓库就能查看它的工作树。</Text>
            {addField}
          </Box>
        )}
        {now.status === 'error' && (
          <Box flexDirection="column" gap={GAP.tight}>
            <Text color="error">读取失败</Text>
            <Text size="caption" dimColor>{now.message}</Text>
          </Box>
        )}
        {openTab === 'graph' && reel === null && thumbnail(e.props.bodyColumns)}
        {openTab === 'graph' && graphPage()}
        {openTab === 'trees' && focus !== null && (
          treeBlock()
        )}
        {openTab === 'trees' && recent.length > 0 && (
          <Box flexDirection="column" gap={GAP.tight}>
            <Text size="caption" weight="semibold" dimColor>最近活动</Text>
            <Box flexDirection="column">{recent.map(eventRow)}</Box>
          </Box>
        )}
      </Box>
    )
  })
}
