import type { Overview, Strand } from '../types'
import type { Run } from './git'
import { layout, TINTS } from './graph'
import type { Cell } from './graph'

/** 缩略图最多统计这么多个提交；更早的不画，并在说明里写明。 */
export const OVERVIEW_LIMIT = 3000
const MAX_STRANDS = 500
export const OVERVIEW_PX = 84

type Node = { hash: string; parents: string[]; at: number }

export function parseNodes(text: string): Node[] {
  return text.split('\n').filter(Boolean).map(line => {
    const [hash = '', at = '0', ...parents] = line.split(' ')
    return { hash, at: Number(at) * 1000, parents: parents.filter(Boolean) }
  })
}

const DAY = 86_400_000
const PACE_PARTS = 48
/**
 * 每一段前后提交有多密：数一数那段时间附近一共有几个提交。
 * 缩略图的横轴是第几个提交而不是时间，所以疏密要另外画出来。
 */
export function paceOf(times: readonly number[]): number[] {
  const parts = Math.min(PACE_PARTS, Math.floor(times.length / 2))
  if (parts < 4) return []
  const sorted = [...times].sort((a, b) => a - b)
  const reach = Math.max(DAY / 2, ((sorted.at(-1) ?? 0) - (sorted[0] ?? 0)) / 80)
  /** 早于 when 的有几个 */
  const before = (when: number) => {
    let low = 0
    let high = sorted.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((sorted[middle] ?? 0) < when) low = middle + 1
      else high = middle
    }
    return low
  }
  const near = Array.from({ length: parts }, (_, at) => {
    const part = times.slice(Math.floor((at * times.length) / parts), Math.floor(((at + 1) * times.length) / parts))
    // 历史按分支排列，时间不一定连续，取中间的一个代表这一段。
    const when = [...part].sort((a, b) => a - b)[Math.floor(part.length / 2)] ?? 0
    return before(when + reach) - before(when - reach)
  })
  const most = Math.max(...near)
  // 开平方：个别特别密的日子不至于把其余都压平。
  return near.map(one => Math.round(Math.sqrt(one / most) * 100) / 100)
}

/** 把逐行的列布局归并成一条条枝蔓：每条只记起止和两端接在哪里。 */
export function summarize(root: string, nodes: readonly Node[], heads: readonly string[]): Overview {
  const rows = layout(nodes.map(one => ({ ...one, author: '', refs: [], subject: '' })))
  const strands = new Map<number, Strand>()
  const at = (tint: number, lane: number, row: number): Strand => {
    let strand = strands.get(tint)
    if (strand === undefined) {
      strand = { tint, lane, from: row, to: row, start: null, end: null }
      strands.set(tint, strand)
    }
    return strand
  }
  const spots: Overview['heads'] = {}
  rows.forEach((row, index) => {
    const own = at(row.tint, row.lane, index)
    own.to = index
    for (const one of row.joins) {
      const strand = at(one.tint, one.lane, index)
      strand.end = { row: index, lane: row.lane }
      strand.to = index
    }
    for (const one of row.forks) {
      if (!strands.has(one.tint)) {
        at(one.tint, one.lane, index).start = { row: index, lane: row.lane }
      }
    }
    const hash = nodes[index]?.hash ?? ''
    if (heads.includes(hash)) spots[hash] = { row: index, lane: row.lane, tint: row.tint }
  })
  const headTints = new Set(Object.values(spots).map(one => one.tint))
  const kept = [...strands.values()]
    .sort((a, b) =>
      Number(headTints.has(b.tint)) - Number(headTints.has(a.tint)) || (b.to - b.from) - (a.to - a.from))
    .slice(0, MAX_STRANDS)
  return {
    root, count: nodes.length, isCut: nodes.length >= OVERVIEW_LIMIT, strands: kept, heads: spots,
    newestAt: nodes[0]?.at ?? 0, oldestAt: nodes.at(-1)?.at ?? 0,
    pace: paceOf(nodes.map(one => one.at)),
  }
}

export async function readOverview(
  run: Run, root: string, heads: readonly string[],
): Promise<Overview | null> {
  const ran = await run([
    'git', '--no-optional-locks', '-C', root, 'log', '--topo-order', '-n', String(OVERVIEW_LIMIT),
    '--format=%H %ct %P', '--branches', '--remotes', '--tags', ...new Set(heads), '--',
  ])
  return ran.exitCode === 0 ? summarize(root, parseNodes(ran.stdout), heads) : null
}

/** 主线居中，其他列交替分布在上下，像枝条往两侧长。 */
const sideOf = (lane: number) =>
  lane === 0 ? 0 : lane % 2 === 1 ? -(lane + 1) / 2 : lane / 2

/** 扩散的光圈；系统设为减少动态时只留静止的一圈 */
export const WAVE_CSS = `.w{fill:none;stroke:${TINTS[0]};stroke-width:1.4;transform-origin:center;transform-box:fill-box;animation:w 2.4s cubic-bezier(.2,.6,.4,1) infinite}.late{animation-delay:1.2s}@keyframes w{0%{transform:scale(1);opacity:.75}100%{transform:scale(3.4);opacity:0}}@media(prefers-reduced-motion:reduce){.w{animation:none;opacity:.4;transform:scale(1.8)}.late{display:none}}`

export type Spot = { hash: string; isLive: boolean; isCurrent: boolean }

const PAD = 14
export const xAt = (row: number, count: number, width: number) =>
  width - PAD - (row / Math.max(1, count - 1)) * (width - PAD * 2)

/** 点击位置（0 到 1）对应第几个提交。 */
export const rowAt = (share: number, count: number, width: number) =>
  Math.max(0, Math.min(count - 1, Math.round(
    (1 - (share * width - PAD) / (width - PAD * 2)) * (count - 1),
  )))

/** 提交在缩略图里的坐标；同一位置永远得到同一形状。 */
function scaleOf(view: Overview, width: number, height: number) {
  const middle = height / 2
  const reach = Math.max(1, ...view.strands.map(one => Math.abs(sideOf(one.lane))))
  const step = Math.min(13, (middle - (height < 60 ? 5 : 12)) / reach)
  const x = (row: number) => xAt(row, view.count, width)
  // 轻微起伏让枝蔓不呆板。
  const y = (lane: number, row: number) =>
    middle + sideOf(lane) * step + Math.sin(x(row) / 46 + lane * 1.7) * Math.min(2.4, step * 0.4)
  return { step, x, y }
}

/** 正在修改的工作树：一圈圈向外扩散的光。单独成图，盖在不能重画的提交图上。 */
export function rippleSvg(view: Overview, width: number, hashes: readonly string[]): string {
  const { x, y } = scaleOf(view, width, OVERVIEW_PX)
  const rings = hashes.flatMap(hash => {
    const head = view.heads[hash]
    if (head === undefined) return []
    const at = `cx="${x(head.row).toFixed(1)}" cy="${y(head.lane, head.row).toFixed(1)}"`
    return [`<circle class="w" ${at} r="4"/><circle class="w late" ${at} r="4"/><circle ${at} r="4" fill="${TINTS[0]}"/><circle ${at} r="1.4" fill="#fff"/>`]
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${OVERVIEW_PX}" viewBox="0 0 ${width} ${OVERVIEW_PX}"><style>${WAVE_CSS}${IN_CSS}</style><g class="in">${rings.join('')}</g></svg>`
}

/** 标记等枝蔓画到那里才浮现 */
const IN_CSS = '.in{animation:in .35s .65s ease-out backwards}@keyframes in{0%{opacity:0}}@media(prefers-reduced-motion:reduce){.in{animation:none}}'
/** 从左到右画出来；系统设为减少动态时直接显示 */
const DRAW_CSS = '.vr{transform-origin:left;animation:v .9s cubic-bezier(.3,.1,.2,1) backwards}@keyframes v{0%{transform:scaleX(0)}}@media(prefers-reduced-motion:reduce){.vr{animation:none}}'

/** 工作树的位置和灰框，与枝蔓分开画：它们常变，枝蔓不常变。 */
function marksOf(
  view: Overview, width: number, spots: readonly Spot[],
  range: { from: number; to: number } | null, height: number,
): { frame: string; dots: string; style: string } {
  const { x, y } = scaleOf(view, width, height)
  const n = (value: number) => value.toFixed(1)
  const dots = spots.flatMap(spot => {
    const head = view.heads[spot.hash]
    if (head === undefined) return []
    const color = spot.isLive || spot.isCurrent ? TINTS[0] : TINTS[head.tint % TINTS.length]
    const at = `cx="${n(x(head.row))}" cy="${n(y(head.lane, head.row))}"`
    return [
      (spot.isLive ? `<circle class="w" ${at} r="4"/><circle class="w late" ${at} r="4"/>`
        : `<circle ${at} r="7.5" fill="${color}" opacity=".24"/>`)
      + `<circle ${at} r="3.6" fill="${color}"/><circle ${at} r="1.3" fill="#fff"/>`,
    ]
  }).join('')
  const right = range === null ? 0 : Math.min(width - 2, x(range.from) + 5)
  const edge = range === null ? 0 : Math.min(right - 10, x(Math.min(range.to, view.count) - 1) - 5)
  const frame = range === null ? ''
    : `<rect x="${n(edge)}" y="1.5" width="${n(right - edge)}" height="${height - 3}" rx="5" fill="${TINTS[0]}" fill-opacity=".14" stroke="${TINTS[0]}" stroke-opacity=".8" stroke-width="1.5"/>`
  return { frame, dots, style: spots.some(one => one.isLive) ? `<style>${WAVE_CSS}</style>` : '' }
}

/** 单独一层的标记，盖在不带标记的缩略图上：开始或停止修改时，下面的图不用重画。 */
export function marksSvg(
  view: Overview, width: number, spots: readonly Spot[], range: { from: number; to: number } | null, isEntering: boolean,
): string {
  const { frame, dots, style } = marksOf(view, width, spots, range, OVERVIEW_PX)
  const enter = isEntering
    ? `<style>${IN_CSS}</style>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${OVERVIEW_PX}" viewBox="0 0 ${width} ${OVERVIEW_PX}">${style}${enter}${frame}<g class="in">${dots}</g></svg>`
}

const PACE_PX = 22
/** 贴着底边的一层淡淡的起伏，越高表示那段时间提交越密 */
function paceSvg(view: Overview, width: number, height: number): string {
  if (view.pace.length === 0 || height < 60) return ''
  const n = (value: number) => String(Math.round(value * 10) / 10)
  const spots = view.pace.map((one, at) => ({
    x: xAt(((at + 0.5) / view.pace.length) * (view.count - 1), view.count, width), y: height - 1 - one * PACE_PX,
  }))
  const [first, last] = [spots[0], spots.at(-1)]
  if (first === undefined || last === undefined) return ''
  // 相邻两点的中点相连，转角处自然圆滑。
  const curve = spots.slice(1).map((one, at) => {
    const from = spots[at] ?? one
    return `Q${n(from.x)} ${n(from.y)} ${n((from.x + one.x) / 2)} ${n((from.y + one.y) / 2)}`
  }).join('')
  const right = width - PAD
  const line = `M${right} ${n(first.y)}${curve}L${PAD} ${n(last.y)}`
  return `<path d="${line}V${height}H${right}Z" fill="#8a8a85" opacity=".16"/><path d="${line}" stroke="#8a8a85" opacity=".45"/>`
}

export function overviewSvg(
  view: Overview, width: number, spots: readonly Spot[],
  /** 灰框标出的提交范围 */
  range: { from: number; to: number } | null,
  height = OVERVIEW_PX,
  /** 出现时从最早的提交画到最新的 */
  isEntering = false,
): string {
  const { step, x, y } = scaleOf(view, width, height)
  const n = (value: number) => value.toFixed(1)
  const headTints = new Set(Object.values(view.heads).map(one => one.tint))

  const draw = (strand: Strand) => {
    const color = TINTS[strand.tint % TINTS.length]
    const right = x(strand.from)
    const left = x(strand.to)
    const span = right - left
    const bend = Math.min(18, span / 2)
    const isTrunk = strand.lane === 0
    // 短分支离主线近一些，画成一道小弧；否则挤在一起会变成一排竖条。
    if (!isTrunk && span < 40 && !headTints.has(strand.tint)) {
      if (span < 2.5) return ''
      const from = y(0, strand.from)
      const to = y(0, strand.to)
      const lift = Math.sign(sideOf(strand.lane)) * Math.min(Math.abs(sideOf(strand.lane)) * step, span * 0.55)
      return `<path d="M${n(right)} ${n(from)}C${n(right - span * 0.25)} ${n(from + lift * 1.33)} ${n(left + span * 0.25)} ${n(to + lift * 1.33)} ${n(left)} ${n(to)}" stroke="${color}" stroke-width="1.1" opacity=".6"/>`
    }
    let d: string
    let a = right
    let b = left
    if (strand.start !== null) {
      a = right - bend
      d = `M${n(right)} ${n(y(strand.start.lane, strand.start.row))}C${n(right - bend * 0.6)} ${n(y(strand.start.lane, strand.start.row))} ${n(right - bend * 0.4)} ${n(y(strand.lane, strand.from))} ${n(a)} ${n(y(strand.lane, strand.from))}`
    } else d = `M${n(right)} ${n(y(strand.lane, strand.from))}`
    if (strand.end !== null) b = left + bend
    const parts = Math.max(1, Math.min(24, Math.round((a - b) / 36)))
    for (let i = 1; i <= parts && a - b > 2; i += 1) {
      const px = a + ((b - a) * i) / parts
      const row = ((width - PAD - px) / (width - PAD * 2)) * (view.count - 1)
      d += `L${n(px)} ${n(y(strand.lane, row))}`
    }
    if (strand.end !== null) {
      const endY = y(strand.end.lane, strand.end.row)
      const laneY = y(strand.lane, strand.to)
      d += `C${n(b - bend * 0.6)} ${n(laneY)} ${n(b - bend * 0.4)} ${n(endY)} ${n(left)} ${n(endY)}`
    }
    const isHead = headTints.has(strand.tint)
    const size = isTrunk ? 2.6 : isHead ? 2 : 1.2
    return (isTrunk || isHead ? `<path d="${d}" stroke="${color}" stroke-width="${size * 3.6}" opacity=".13"/>` : '')
      + `<path d="${d}" stroke="${color}" stroke-width="${size}" opacity="${isTrunk || isHead ? 1 : 0.7}"/>`
  }

  const { frame, dots, style } = marksOf(view, width, spots, range, height)
  const enter = isEntering ? `<style>${DRAW_CSS}${IN_CSS}</style>` : ''
  const back = [...view.strands].sort((a, b) =>
    Number(a.lane === 0) - Number(b.lane === 0) || Number(headTints.has(a.tint)) - Number(headTints.has(b.tint)))
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${style}${enter}<defs><linearGradient id="vf"><stop stop-color="#fff" stop-opacity=".3"/><stop offset=".55" stop-color="#fff"/></linearGradient><mask id="vm" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}"><rect${isEntering ? ' class="vr"' : ''} width="${width}" height="${height}" fill="url(#vf)"/></mask></defs>${frame}<g mask="url(#vm)" fill="none" stroke-linecap="round" stroke-linejoin="round">${paceSvg(view, width, height)}${back.map(draw).join('')}</g>${isEntering ? `<g class="in">${dots}</g>` : dots}</svg>`
}

const BLOCKS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇']

/** 终端缩略图：高度是同时进行的分支数，下面一行标出工作树。 */
export function overviewCells(
  view: Overview, columns: number, spots: readonly Spot[],
): { bars: Cell[]; marks: Cell[] } {
  const width = Math.max(8, Math.min(columns, 120))
  const column = (row: number) =>
    width - 1 - Math.round((row / Math.max(1, view.count - 1)) * (width - 1))
  const bars: Cell[] = Array.from({ length: width }, (_, at) => {
    const live = view.strands.filter(one => column(one.to) <= at && at <= column(one.from))
    const top = live.reduce((most, one) => one.lane > (most?.lane ?? -1) ? one : most, live[0])
    return {
      text: BLOCKS[Math.min(BLOCKS.length - 1, Math.max(0, live.length - 1))] ?? '▁',
      tint: (top?.tint ?? 0) % TINTS.length,
    }
  })
  const marks: Cell[] = Array.from({ length: width }, () => ({ text: ' ', tint: 0 }))
  for (const spot of spots) {
    const head = view.heads[spot.hash]
    if (head !== undefined) {
      marks[column(head.row)] = {
        text: spot.isLive ? '✻' : '◆', tint: spot.isLive || spot.isCurrent ? 0 : head.tint,
      }
    }
  }
  return { bars, marks }
}
