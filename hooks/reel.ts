import type { Commit, CommitFile, Overview } from '../types'
import { type GraphRow, lanesOf, NODE_Y, ROW_PX, tintOf, TURN_Y } from './graph'
import { OVERVIEW_PX, overviewSvg, type Spot, xAt } from './overview'

/**
 * 桌面应用不把滚轮和框内的点击交给插件，所以整段提交画进一张图，由浏览器自己滚。
 * 图里没有脚本：整张图固定不动，只有提交列表和橙色框随滚动推进；
 * 每条提交的改动文件预先画好，悬停或点中时由样式显示。
 */
export const REEL_ROWS = 160
const HEAD_PX = OVERVIEW_PX + 24
/** 一张图最多 131072 个字符，留些余量 */
const MOST_CHARS = 126_000

/** 面板剩下多少像素就用多少；rows 是面板能显示的行数，每行 20 像素。 */
export function reelHeight(rows: number): number {
  // 标题、页签、底部按钮和间距约占 170 像素。
  return Math.max(520, Math.min(1100, Math.floor((rows * 20 - 170) / 20) * 20))
}

export const esc = (text: string) => text
  .replace(/[\x00-\x1f\x7f]/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 按估算宽度截断：汉字约一个字号宽，字母约六成。 */
export function cut(text: string, room: number, size: number): string {
  let used = 0
  let kept = ''
  for (const char of text) {
    used += char.charCodeAt(0) > 0x2e7f ? size : /[A-Zmw]/.test(char) ? size * 0.68 : size * 0.52
    if (used > room - size) return `${kept.trimEnd()}…`
    kept += char
  }
  return kept
}

const two = (value: number) => String(value).padStart(2, '0')
/** 写成固定日期：用「几分钟前」的话图会一直变，滚动位置就保不住。 */
export function dateOf(at: number): string {
  const day = new Date(at)
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())} ${two(day.getHours())}:${two(day.getMinutes())}`
}

/** 路径太长时保留结尾，文件名最重要。 */
function tail(path: string, room: number): string {
  const most = Math.floor(room / 6.9)
  return path.length > most ? `…${path.slice(1 - most)}` : path
}

/** 文件状态一律写成一个字；「新」是还没有纳入版本管理的文件 */
export const CODES: Record<string, string> = {
  A: '增', M: '改', D: '删', R: '移', C: '拷', T: '改', U: '冲', '?': '新',
}
/** 「feat:」「fix(ui):」这类前缀调淡，让说明本身更突出 */
function titleOf(text: string): string {
  const kind = /^[a-z]+(\([^)]*\))?!?:\s/.exec(text)?.[0]
  return kind === undefined ? esc(text) : `<tspan class="k">${esc(kind)}</tspan>${esc(text.slice(kind.length))}`
}
/** 枝条区固定宽度：各段历史的分支数不同，文字也不会左右跳 */
const ART_PX = 66

/** 相邻行的竖线连成一笔，几百行也只有很少的字符。 */
export function strokes(
  rows: readonly GraphRow[], count: number, lanes: number, step: number,
  size = { row: ROW_PX, node: NODE_Y, turn: TURN_Y },
): string {
  const pull = Math.min(8, (size.turn - size.node) / 3)
  const lean = pull * 0.375
  const x = (lane: number) => Math.min(lane, lanes - 1) * step + step / 2 + 1
  const paths = new Map<string, string[]>()
  const open = new Map<string, { from: number; to: number }>()
  const add = (color: string, d: string) => {
    const list = paths.get(color)
    if (list === undefined) paths.set(color, [d])
    else list.push(d)
  }
  const close = (key: string) => {
    const run = open.get(key)
    if (run === undefined) return
    const [color = '', at = ''] = key.split(' ')
    add(color, `M${at} ${run.from}V${run.to}`)
    open.delete(key)
  }
  const down = (color: string, at: number, from: number, to: number) => {
    const key = `${color} ${at}`
    const run = open.get(key)
    if (run !== undefined && run.to === from) run.to = to
    else {
      close(key)
      open.set(key, { from, to })
    }
  }
  for (let i = 0; i < count; i += 1) {
    const row = rows[i]
    if (row === undefined) break
    const next = rows[i + 1]
    const top = i * size.row
    const node = top + size.node
    const turn = top + size.turn
    const end = top + size.row
    const middle = (node + turn) / 2
    const nodeX = x(row.lane)
    const merging = new Set(next?.joins.map(one => one.lane))
    const target = next === undefined ? 0 : x(next.lane)
    const bend = (from: number, to: number) =>
      `M${from} ${node}C${from} ${middle + lean} ${to} ${middle - lean} ${to} ${turn}`
    for (const one of row.through) {
      if (one.lane >= lanes) continue
      const color = tintOf(one.tint)
      if (merging.has(one.lane)) {
        down(color, x(one.lane), top, node)
        add(color, bend(x(one.lane), target))
      } else down(color, x(one.lane), top, end)
    }
    for (const one of row.forks) {
      if (one.lane >= lanes) continue
      const color = tintOf(one.tint)
      const isThrough = row.through.some(old => old.lane === one.lane)
      if (merging.has(one.lane) && !isThrough) {
        add(color, `M${nodeX} ${node}C${x(one.lane)} ${node + pull} ${x(one.lane)} ${turn - pull} ${target} ${turn}`)
      } else {
        add(color, bend(nodeX, x(one.lane)))
        if (!isThrough) down(color, x(one.lane), turn, end)
      }
    }
    const own = tintOf(row.tint)
    if (row.hasAbove) down(own, nodeX, top, node)
    if (row.hasBelow && merging.has(row.lane)) add(own, bend(nodeX, target))
    else if (row.hasBelow) down(own, nodeX, node, end)
  }
  for (const key of [...open.keys()]) close(key)
  return [...paths].map(([color, list]) => {
    const d = list.join('')
    return `<path d="${d}" stroke="${color}" stroke-width="7" opacity=".13"/><path d="${d}" stroke="${color}" stroke-width="2.4"/>`
  }).join('')
}

export type ReelRow = { commit: Commit; line: GraphRow; mark: 'none' | 'tree' | 'current'; labels: string[]; files: CommitFile[] | null }

export function reelSvg(
  map: Overview, width: number, height: number, spots: readonly Spot[], from: number,
  rows: readonly ReelRow[], next: GraphRow | undefined, total: number,
): { source: string; count: number } {
  const lines = rows.map(one => one.line)
  const lanes = lanesOf(lines)
  const step = Math.min(lanes <= 3 ? 20 : 14, Math.floor(ART_PX / lanes))
  const left = ART_PX + 8
  const room = width - left - 6
  // 下方留给改动文件，其余是提交列表。
  const detail = Math.max(150, Math.min(220, Math.round(height * 0.26)))
  const view = height - HEAD_PX - detail
  const most = Math.floor((detail - 66) / 19)
  const parts: string[] = []
  const details: string[] = []
  const rules: string[] = []
  const pins: string[] = []
  let size = 0
  let count = 0
  const art = strokes(next === undefined ? lines : [...lines, next], rows.length, lanes, step)
  const strip = overviewSvg(map, width, spots, null, OVERVIEW_PX, true)
  // 样式和页眉约占四千字符。
  const budget = MOST_CHARS - art.length - strip.length - 5000
  for (const { commit, line, mark, labels, files } of rows) {
    const y = count * ROW_PX
    const cx = Math.min(line.lane, lanes - 1) * step + step / 2 + 1
    const color = mark === 'current' ? tintOf(0) : tintOf(line.tint)
    const node = mark !== 'none'
      ? `<circle cx="${cx}" cy="${y + NODE_Y}" r="9" fill="${color}" opacity=".2"/><circle cx="${cx}" cy="${y + NODE_Y}" r="4.8" fill="${color}"/><circle cx="${cx}" cy="${y + NODE_Y}" r="1.7" fill="#fff"/>`
      : line.forks.length > 0
        ? `<path d="M${cx} ${y + NODE_Y - 5}l5 5l-5 5l-5-5z" fill="${color}"/>`
        : `<circle cx="${cx}" cy="${y + NODE_Y}" r="4.8" fill="${color}"/>`
    const day = dateOf(commit.at).slice(5)
    const tag = labels.length > 0
      ? `<tspan fill="${color}" font-weight="600">${esc(cut(labels.join('  '), room - 84, 12))}</tspan>`
      : esc(cut(commit.author, room - 84, 12))
    // 工作树所在的提交，用一串细点把节点和文字连起来。
    const lead = mark === 'none' || left - cx < 34 ? ''
      : `<path d="M${cx + 15} ${y + NODE_Y}H${left - 9}" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="0 6" opacity=".5"/>`
    const part = `<g class="r" id="r${count}" tabindex="0"><rect class="h" y="${y}" width="${width}" height="${ROW_PX - 4}" rx="8"/>${lead}${node}<text class="s" x="${left}" y="${y + 20}">${titleOf(cut(commit.subject || '（无说明）', room, 14))}</text><text class="q" x="${left}" y="${y + 38}">${tag}</text><text class="q" x="${width - 6}" y="${y + 38}" text-anchor="end">${day}</text></g>`
    const shown = files === null ? [] : files.slice(0, files.length > most ? most - 1 : most)
    const list = shown.map((one, at) =>
      `<text y="${64 + at * 19}"><tspan class="${one.code}">${CODES[one.code] ?? one.code}</tspan><tspan class="f" x="22">${esc(tail(one.path, width - 30))}</tspan></text>`).join('')
    const rest = files === null ? '没有读到这条提交的改动'
      : files.length === 0 ? '没有文件改动'
        : files.length > shown.length ? `还有 ${files.length - shown.length}${files.length >= 200 ? '+' : ''} 个文件` : ''
    const panel = `<g class="d" id="d${count}"><text class="s" y="22">${titleOf(cut(commit.subject || '（无说明）', width, 14))}</text><text class="q" y="42">${commit.hash.slice(0, 10)} · ${esc(cut(commit.author, 150, 12))}${files === null ? '' : ` · ${files.length} 个文件`}</text>${list}${rest === '' ? '' : `<text class="q" y="${64 + shown.length * 19}">${rest}</text>`}</g>`
    const rule = `svg:has(#r${count}:hover) #d${count},`
    const pin = `svg:has(#r${count}:focus) #d${count},`
    const cost = part.length + panel.length + rule.length + pin.length
    if (size + cost > budget) break
    size += cost
    parts.push(part)
    details.push(panel)
    rules.push(rule)
    pins.push(pin)
    count += 1
  }
  const isLast = from + count >= total
  const list = count * ROW_PX + (isLast ? 0 : 30)
  const travel = Math.max(0, list - view)
  const start = xAt(from, map.count, width)
  const end = xAt(from + Math.max(0, count - Math.floor(view / ROW_PX)), map.count, width)
  const foot = height - detail
  const source = `<svg xmlns="http://www.w3.org/2000/svg" class="reel" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><style>
:root{color-scheme:light dark;background:transparent}
html{height:${height + travel}px!important;margin:0!important;overflow-x:hidden!important;overflow-y:auto!important;overscroll-behavior:none;scrollbar-width:none}
body{margin:0!important;padding:0!important}
svg.reel{display:block!important;position:fixed!important;top:0;left:0;width:${width}px!important;height:${height}px!important;max-width:none!important;max-height:none!important;user-select:none;font-family:system-ui,"Segoe UI","Microsoft YaHei",sans-serif}
.s{font-size:14px;font-weight:500;fill:#1f1e1d}.q,.d text{font-size:12px}.q{fill:#73726c}.d .s{font-size:14px}.k{fill:#8a8982;font-weight:400}.f{fill:#3d3d3a;font-family:Consolas,monospace}
.h{fill:#8a8a85;fill-opacity:0}.r{cursor:pointer;outline:none}.r:hover>.h{fill-opacity:.1}.r:focus>.h{fill:#D97757;fill-opacity:.14}
.M,.T{fill:#a86b00}.A{fill:#2f8a4c}.D{fill:#c8412f}.R,.C{fill:#3d74d6}.d{user-select:text}
@media(prefers-color-scheme:dark){.s{fill:#f0eee6}.k{fill:#94938b}.q{fill:#a3a29a}.f{fill:#d6d4ca}.M,.T{fill:#d9a441}.A{fill:#6cc088}.D{fill:#ec7a68}.R,.C{fill:#85aaf2}}
.d{visibility:hidden;transition:visibility 0s .1s}
svg:not(:has(.r:hover,.r:focus,.d:hover)) #d0{visibility:visible}
${rules.join('')}.d:hover{visibility:visible}
svg:has(.r:focus) .d{visibility:hidden!important}
${pins.join('')}#none{visibility:visible!important;transition:none}
/* 打开时最上面几条依次浮现；这段是固定的，不影响滚动位置 */
.r{animation:i .35s ease-out backwards}.l{animation:i .6s ease-out backwards}${Array.from({ length: 11 }, (_, at) => `#r${at + 1}{animation-delay:${(at + 1) * 35}ms}`).join('')}@keyframes i{0%{opacity:0}}@media(prefers-reduced-motion:reduce){.r,.l{animation:none}}
@supports(animation-timeline:scroll()){.p{animation:p linear both;animation-timeline:scroll(root)}.b{animation:b linear both;animation-timeline:scroll(root)}}
@keyframes p{to{transform:translateY(-${travel}px)}}
@keyframes b{to{transform:translateX(${(end - start).toFixed(1)}px)}}
</style><clipPath id="k"><rect y="${HEAD_PX}" width="${width}" height="${view}"/></clipPath><linearGradient id="e" x2="0" y2="1"><stop stop-color="#fff" stop-opacity="0"/><stop offset="${(8 / view).toFixed(4)}" stop-color="#fff"/><stop offset="${(1 - 20 / view).toFixed(4)}" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><mask id="m" maskUnits="userSpaceOnUse" x="0" y="${HEAD_PX}" width="${width}" height="${view}"><rect y="${HEAD_PX}" width="${width}" height="${view}" fill="url(#e)"/></mask><g clip-path="url(#k)" mask="url(#m)"><g class="p"><g transform="translate(0 ${HEAD_PX})"><g class="l" fill="none" stroke-linecap="round">${art}</g>${parts.join('')}${isLast ? '' : `<text class="q" x="${width / 2}" y="${list - 10}" text-anchor="middle">点下方「更早」继续</text>`}</g></g></g>${strip}<rect class="b" x="${(start - 6).toFixed(1)}" y="1.5" width="12" height="${OVERVIEW_PX - 3}" rx="5" fill="#D97757" fill-opacity=".16" stroke="#D97757" stroke-width="1.5"/><text class="q" y="${OVERVIEW_PX + 13}">${dateOf(map.oldestAt).slice(0, 10)}</text><text class="q" x="${width / 2}" y="${OVERVIEW_PX + 13}" text-anchor="middle">${map.isCut ? '最近 ' : ''}${map.count} 个提交</text><text class="q" x="${width}" y="${OVERVIEW_PX + 13}" text-anchor="end">${dateOf(map.newestAt).slice(0, 10)}</text><path d="M0 ${foot + .5}H${width}" stroke="#8a8a85" stroke-opacity=".35"/><g transform="translate(0 ${foot + 4})">${details.join('')}</g></svg>`
  return { source, count }
}
