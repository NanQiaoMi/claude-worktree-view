import type { Commit, CommitFile, Ref } from '../types'
import type { Run } from './git'

export const PAGE = 60
const MAX_LANES = 10
const MAX_FILES = 200

const FIELD = '\x1f'

// 分支线的颜色：在深浅两种主题下都看得清。第一条用 Claude 橙。
export const TINTS = [
  '#D97757', '#5B8DEF', '#4FA86B', '#9B7BD8', '#C99A2E', '#3BA7A7', '#D0679D',
] as const

const git = (root: string, ...args: string[]) => [
  'git', '--no-optional-locks', '-C', root, ...args,
]

export function parseRefs(text: string): Ref[] {
  const found: Ref[] = []
  for (const part of text.split(', ')) {
    const name = part.replace(/^HEAD -> /, '')
    if (name.startsWith('refs/heads/')) found.push({ kind: 'branch', name: name.slice(11) })
    else if (name.startsWith('tag: refs/tags/')) found.push({ kind: 'tag', name: name.slice(15) })
    else if (name.startsWith('refs/remotes/') && !name.endsWith('/HEAD')) {
      found.push({ kind: 'remote', name: name.slice(13) })
    }
  }
  // 远程分支与同名本地分支在同一提交上时，只留本地的，少一个重复标签。
  return found.filter(one => one.kind !== 'remote' || !found.some(own =>
    own.kind === 'branch' && one.name.slice(one.name.indexOf('/') + 1) === own.name))
}

export function parseLog(text: string): Commit[] {
  return text.split('\0').filter(Boolean).map(record => {
    const [hash = '', parents = '', at = '0', author = '', refs = '', ...subject] =
      record.replace(/^\n/, '').split(FIELD)
    return {
      hash,
      parents: parents.split(' ').filter(Boolean),
      at: Number(at) * 1000,
      author,
      refs: parseRefs(refs),
      subject: subject.join(FIELD).slice(0, 160),
    }
  })
}

const firstLine = (text: string) => text.trim().split('\n')[0] || 'git 没有返回说明'

/** 所有分支、远程分支、标签和各工作树所在提交的历史，只读最近 limit 条。 */
export async function readLog(
  run: Run, root: string, heads: readonly string[], limit: number,
): Promise<{ commits: Commit[]; isEnd: boolean } | { error: string }> {
  const ran = await run(git(
    root, 'log', '--topo-order', '-z', '-n', String(limit + 1), '--decorate=full',
    '--format=%H%x1f%P%x1f%ct%x1f%an%x1f%D%x1f%s',
    '--branches', '--remotes', '--tags', ...new Set(heads), '--',
  ))
  if (ran.exitCode !== 0) return { error: firstLine(ran.stderr) }
  const commits = parseLog(ran.stdout)
  return { commits: commits.slice(0, limit), isEnd: commits.length <= limit }
}

/** 引用有没有变：变了才需要重新读历史。 */
export async function readSignature(run: Run, root: string, heads: readonly string[]) {
  const ran = await run(git(root, 'for-each-ref', '--format=%(objectname) %(refname)'))
  return `${root}\n${heads.join()}\n${ran.stdout}`
}

/** 某个提交改动的文件；合并提交与它的第一个父提交比较。 */
export async function readFiles(run: Run, root: string, hash: string): Promise<CommitFile[]> {
  const ran = await run(git(
    root, 'show', '--format=', '--raw', '-z', '--no-ext-diff', '--no-textconv',
    '--diff-merges=first-parent', hash, '--',
  ))
  if (ran.exitCode !== 0) throw new Error(firstLine(ran.stderr))
  return parseFiles(ran.stdout)
}

/** 读 `--raw -z` 的文件清单；后面跟着 `--numstat` 时，把行数配到对应的文件上。 */
export function parseFiles(text: string): CommitFile[] {
  const parts = text.split('\0').map(one => one.replace(/^\n/, '')).filter(Boolean)
  const files = new Map<string, CommitFile>()
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? ''
    if (part.startsWith(':')) {
      const code = part.slice(part.lastIndexOf(' ') + 1).charAt(0)
      // 重命名和复制后面跟两个路径，取新路径。
      i += code === 'R' || code === 'C' ? 2 : 1
      const path = parts[i]
      if (path !== undefined && files.size < MAX_FILES) files.set(path, { code, path, lines: null })
      continue
    }
    const found = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(part)
    if (found === null) continue
    const [, added = '', removed = '', own = ''] = found
    // 重命名时这里没有路径，旧、新路径在后面两段。
    if (own === '') i += 2
    const file = files.get(own === '' ? parts[i] ?? '' : own)
    if (file !== undefined) file.lines = added === '-' ? 'binary' : [Number(added), Number(removed)]
  }
  return [...files.values()]
}

export type Line = { lane: number; tint: number }
export type GraphRow = {
  lane: number
  tint: number
  /** 上方是否有线连到这个节点 */
  hasAbove: boolean
  /** 首个父提交是否沿本列继续向下 */
  hasBelow: boolean
  /** 与本节点无关、直接穿过的线 */
  through: Line[]
  /** 从上方并入本节点的线（分支从这里分出去） */
  joins: Line[]
  /** 从本节点向下引出的线（合并进来的分支） */
  forks: Line[]
}

type Lane = { hash: string; tint: number } | null

/** 给每个提交分配列。输入按拓扑序排列，子提交总在父提交之前。 */
export function layout(commits: readonly Commit[]): GraphRow[] {
  const lanes: Lane[] = []
  let nextTint = 0
  const claim = (hash: string): number => {
    const free = lanes.indexOf(null)
    const lane = free < 0 ? lanes.length : free
    lanes[lane] = { hash, tint: nextTint }
    nextTint += 1
    return lane
  }

  return commits.map(commit => {
    const waiting = lanes.flatMap((one, lane) => one?.hash === commit.hash ? [lane] : [])
    const hasAbove = waiting.length > 0
    const lane = waiting[0] ?? claim(commit.hash)
    const tint = lanes[lane]?.tint ?? 0
    const joins = waiting.slice(1).map(one => ({ lane: one, tint: lanes[one]?.tint ?? 0 }))
    for (const one of joins) lanes[one.lane] = null

    const through = lanes.flatMap((one, at) =>
      one !== null && at !== lane ? [{ lane: at, tint: one.tint }] : [])
    const [first, ...others] = commit.parents
    lanes[lane] = first === undefined ? null : { hash: first, tint }

    const forks: Line[] = []
    for (const parent of others) {
      const known = lanes.findIndex((one, at) => at !== lane && one?.hash === parent)
      const target = known < 0 ? claim(parent) : known
      forks.push({ lane: target, tint: lanes[target]?.tint ?? 0 })
    }
    while (lanes.length > 0 && lanes.at(-1) === null) lanes.pop()
    return { lane, tint, hasAbove, hasBelow: first !== undefined, through, joins, forks }
  })
}

export const tintOf = (index: number) => TINTS[index % TINTS.length] ?? TINTS[0]

export function lanesOf(rows: readonly GraphRow[]): number {
  let widest = 1
  for (const row of rows) {
    for (const one of [row, ...row.through, ...row.joins, ...row.forks]) {
      widest = Math.max(widest, one.lane + 1)
    }
  }
  return Math.min(widest, MAX_LANES)
}

/** 分支少时与工作树页同样的间距，多时收窄，给文字留位置。 */
export const lanePx = (lanes: number) => lanes <= 3 ? 24 : lanes <= 5 ? 18 : 13
export const graphWidth = (lanes: number) => lanes * lanePx(lanes) + 2
/** 与工作树页一致的行高；曲线都在一行内画完，展开详情时线也不会断。 */
export const ROW_PX = 48
/** 画得比一行高，由行的边界裁掉：行有多高，线就连多长。 */
export const GRAPH_PX = 600
export const NODE_Y = 15
export const TURN_Y = 45

/**
 * 图形界面的一行，与工作树页同样的枝条画法。
 * next 是下一行：要并进下一个节点的分支，在本行下半段就弯过去。
 */
export function rowSvg(
  row: GraphRow, next: GraphRow | undefined, lanes: number, mark: 'none' | 'tree' | 'current',
): string {
  const step = lanePx(lanes)
  const width = graphWidth(lanes)
  const x = (lane: number) => Math.min(lane, lanes - 1) * step + step / 2 + 1
  const nodeX = x(row.lane)
  const merging = new Set(next?.joins.map(one => one.lane))
  const target = next === undefined ? 0 : x(next.lane)
  const parts: string[] = []
  const fades: string[] = []
  const line = (d: string, stroke: string, isTrunk: boolean, extra = '') => {
    const size = isTrunk ? 3 : 2.2
    parts.push(
      `<path d="${d}" stroke="${stroke}" stroke-width="${size * 3.4}" opacity=".13"${extra}/>`,
      `<path d="${d}" stroke="${stroke}" stroke-width="${size}"${extra}/>`,
    )
  }
  const fade = (from: string, to: string) => {
    const id = `f${fades.length}`
    fades.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="${NODE_Y}" x2="0" y2="${TURN_Y}"><stop offset=".35" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`)
    return `url(#${id})`
  }
  const middle = (NODE_Y + TURN_Y) / 2
  const bend = (from: number, to: number) =>
    `M${from} ${NODE_Y}C${from} ${middle + 3} ${to} ${middle - 3} ${to} ${TURN_Y}`
  const nextColor = tintOf(next?.tint ?? 0)

  for (const one of row.through) {
    if (one.lane >= lanes) continue
    const color = tintOf(one.tint)
    if (merging.has(one.lane)) {
      line(`M${x(one.lane)} 0V${NODE_Y}`, color, false)
      line(bend(x(one.lane), target), fade(color, nextColor), false)
    } else line(`M${x(one.lane)} 0V${GRAPH_PX}`, color, one.lane === 0)
  }
  const own = tintOf(row.tint)
  for (const one of row.forks) {
    if (one.lane >= lanes) continue
    const color = tintOf(one.tint)
    const isThrough = row.through.some(old => old.lane === one.lane)
    if (merging.has(one.lane) && !isThrough) {
      // 引出后立刻并入下一个节点：画成一道小弧。
      line(`M${nodeX} ${NODE_Y}C${x(one.lane)} ${NODE_Y + 8} ${x(one.lane)} ${TURN_Y - 8} ${target} ${TURN_Y}`, color, false)
    } else {
      line(`${bend(nodeX, x(one.lane))}${isThrough ? '' : `V${GRAPH_PX}`}`, fade(own, color), false)
    }
  }
  if (row.hasAbove) line(`M${nodeX} 0V${NODE_Y}`, own, row.lane === 0)
  if (row.hasBelow && merging.has(row.lane)) line(bend(nodeX, target), fade(own, nextColor), false)
  else if (row.hasBelow) line(`M${nodeX} ${NODE_Y}V${GRAPH_PX}`, own, row.lane === 0)

  const color = mark === 'current' ? TINTS[0] : own
  const isMerge = row.forks.length > 0
  if (mark !== 'none') {
    parts.push(`<circle cx="${nodeX}" cy="${NODE_Y}" r="9" fill="${color}" opacity=".2"/>`)
  }
  parts.push(isMerge && mark === 'none'
    ? `<path d="M${nodeX} ${NODE_Y - 5}L${nodeX + 5} ${NODE_Y}L${nodeX} ${NODE_Y + 5}L${nodeX - 5} ${NODE_Y}Z" fill="${color}"/>`
    : `<circle cx="${nodeX}" cy="${NODE_Y}" r="4.8" fill="${color}"/>`)
  if (mark !== 'none') parts.push(`<circle cx="${nodeX}" cy="${NODE_Y}" r="1.7" fill="#fff"/>`)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${GRAPH_PX}" viewBox="0 0 ${width} ${GRAPH_PX}"><defs>${fades.join('')}</defs><g fill="none" stroke-linecap="round">${parts.join('')}</g></svg>`
}

export type Cell = { text: string; tint: number }

/** 终端里的一行：每列两格。 */
export function rowCells(row: GraphRow, lanes: number, node: string): Cell[] {
  const cells: Cell[] = Array.from({ length: lanes * 2 }, () => ({ text: ' ', tint: 0 }))
  const put = (at: number, text: string, tint: number) => {
    if (at < cells.length) cells[at] = { text, tint }
  }
  for (const one of row.through) put(one.lane * 2, '│', one.tint)
  const ends = new Map<number, { up: boolean; down: boolean; tint: number }>()
  for (const one of row.joins) ends.set(one.lane, { up: true, down: false, tint: one.tint })
  for (const one of row.forks) {
    const isCrossing = row.through.some(old => old.lane === one.lane)
    ends.set(one.lane, { up: isCrossing || ends.has(one.lane), down: true, tint: one.tint })
  }
  for (const [lane, end] of ends) {
    const isRight = lane > row.lane
    for (let at = Math.min(lane, row.lane) * 2 + 1; at < Math.max(lane, row.lane) * 2; at += 1) {
      const old = cells[at]?.text
      put(at, old === '│' ? '┼' : old === ' ' || old === undefined ? '─' : old, end.tint)
    }
    const corner = end.up && end.down
      ? (isRight ? '┤' : '├') : end.up ? (isRight ? '╯' : '╰') : (isRight ? '╮' : '╭')
    put(lane * 2, corner, end.tint)
  }
  put(row.lane * 2, node, row.tint)
  return cells
}

/** 节点行下方的延续线，展开详情时把线补满。 */
export function belowCells(row: GraphRow, lanes: number): Cell[] {
  const cells: Cell[] = Array.from({ length: lanes * 2 }, () => ({ text: ' ', tint: 0 }))
  const down = [...row.through, ...row.forks]
  if (row.hasBelow) down.push({ lane: row.lane, tint: row.tint })
  for (const one of down) {
    if (one.lane < lanes) cells[one.lane * 2] = { text: '│', tint: one.tint }
  }
  return cells
}

/** 一次读出多条提交各改了哪些文件、各增删几行；合并提交与第一个父提交比。 */
export async function readManyFiles(
  run: Run, root: string, hashes: readonly string[], hasLines = true,
): Promise<Map<string, CommitFile[]>> {
  const found = new Map<string, CommitFile[]>()
  if (hashes.length === 0) return found
  const ran = await run(git(
    root, 'log', '--no-walk=unsorted', '-z', '--raw', ...(hasLines ? ['--numstat'] : []), '--no-ext-diff', '--no-textconv',
    '--diff-merges=first-parent', '--format=%x1e%H%x1f', ...hashes, '--',
  ))
  if (ran.exitCode !== 0) return found
  const records = ran.stdout.split('\x1e').slice(1)
  // 输出太长被截断时，最后一条不完整，当作没有读到。
  if (ran.isStdoutTruncated) records.pop()
  for (const record of records) {
    const at = record.indexOf(FIELD)
    if (at > 0) found.set(record.slice(0, at), parseFiles(record.slice(at + 1)))
  }
  return found
}
