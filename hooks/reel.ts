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
const MOST_CHARS = 129_000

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

/** 条形图左边写「新增」「删除」，右边写行数 */
const BAR_LEFT = 34
const BAR_RIGHT = 52
/** 不足这么多行时条形画不满，免得只改一行也占满整条 */
const BAR_LEAST = 20
/** 下方说明、改动文件的行距，和大面板其他地方一致 */
const LIST_STEP = 20
const LIST_FROM = 22
/** 改动文件从第几行开始：前面是提交说明，以及提交号、作者这一行 */
const LIST_HEAD = 2

type Lines = CommitFile['lines']
const signed = (lines: Lines) => !Array.isArray(lines) ? ''
  : [lines[0] > 0 ? `+${lines[0]}` : '', lines[1] > 0 ? `−${lines[1]}` : ''].filter(Boolean).join(' ')
/** 接在一行文字后面、右对齐的「+增 −删」；二进制文件没有行数，直接写明 */
function countText(lines: Lines, x: number): string {
  if (lines === 'binary') return `<tspan class="q" x="${x}">二进制</tspan>`
  const [first = '', second] = signed(lines).split(' ')
  if (first === '') return ''
  return `<tspan class="${first.startsWith('+') ? 'A' : 'D'}" x="${x}">${first}${second === undefined ? '' : ` <tspan class="D">${second}</tspan>`}</tspan>`
}

/** 一条提交合计增删几行；只要有文件没读到行数就为 null */
export function sumLines(files: readonly CommitFile[]): { added: number; removed: number; binary: number } | null {
  let added = 0
  let removed = 0
  let binary = 0
  let known = 0
  for (const { lines } of files) {
    if (lines === null) continue
    known += 1
    if (lines === 'binary') binary += 1
    else {
      added += lines[0]
      removed += lines[1]
    }
  }
  // 缺一个文件就不是合计，宁可不写。
  return known === 0 || known < files.length ? null : { added, removed, binary }
}

/**
 * 文件清单下方剩余位置里的增删条形图，绿增红删。
 * 地方够时分两行，不够时并成一条，再不够就不画，返回空串。
 */
export function linesSvg(added: number, removed: number, width: number, top: number, room: number): string {
  if (room < 24 || added + removed === 0) return ''
  const isSplit = room >= 52
  const group = (inside: string) => `<g>${inside}</g>`
  if (!isSplit) {
    // 只剩一条的位置：整条是全部改动，看增删各占多少；很少的一边也留 4 像素，免得看不见。
    const y = top + 12
    const cut = removed === 0 ? width : added === 0 ? 0
      : Math.max(4, Math.min(width - 6, Math.round(((width - 2) * added) / (added + removed))))
    return group((cut > 0 ? `<rect class="w A" y="${y}" width="${cut}"/>` : '')
      + (removed > 0 ? `<rect class="w D" x="${cut > 0 ? cut + 2 : 0}" y="${y}" width="${width - (cut > 0 ? cut + 2 : 0)}"/>` : ''))
  }
  const long = width - BAR_LEFT - BAR_RIGHT
  const full = Math.max(BAR_LEAST, added, removed)
  const sizeOf = (count: number) => Math.max(4, Math.round((long * count) / full))
  const hasTitle = room >= 92
  const step = Math.min(28, Math.floor((room - 12) / 2))
  const first = top + 12 + (hasTitle ? 28 : 8)
  const bar = (name: string, code: string, count: number, y: number) =>
    `<text class="q" y="${y}">${name}<tspan class="${count > 0 ? code : 'q'}" x="${width}">${count}</tspan></text><rect y="${y - 8}"/>${count > 0 ? `<rect class="u ${code}" y="${y - 8}" width="${sizeOf(count)}"/>` : ''}`
  return group((hasTitle ? `<text class="q" y="${top + 18}">增删行数</text>` : '')
    + bar('新增', 'A', added, first) + bar('删除', 'D', removed, first + step))
}

/** 文件行数旁的小比例条：最长的一条对应这条提交里改得最多的文件 */
export function sharesSvg(lines: readonly Lines[], most: number, x: number, long: number): string {
  let green = ''
  let red = ''
  lines.forEach((one, at) => {
    if (!Array.isArray(one) || one[0] + one[1] === 0) return
    const y = LIST_FROM + (LIST_HEAD + at) * LIST_STEP - 4
    const whole = Math.max(2, Math.round((long * (one[0] + one[1])) / most))
    // 两种都有时各留至少 1 像素。
    const cut = one[1] === 0 ? whole : one[0] === 0 ? 0
      : Math.max(1, Math.min(whole - 1, Math.round((whole * one[0]) / (one[0] + one[1]))))
    if (cut > 0) green += `M${x} ${y}h${cut}`
    if (whole > cut) red += `M${x + cut} ${y}h${whole - cut}`
  })
  return (green === '' ? '' : `<path class="A" d="${green}"/>`) + (red === '' ? '' : `<path class="D" d="${red}"/>`)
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
  const most = Math.floor((detail - 50) / LIST_STEP)
  const parts: string[] = []
  const details: string[] = []
  const rules: string[] = []
  const pins: string[] = []
  /** 普通节点按颜色连成一笔：长度为 0 的圆头线就是一个圆点 */
  const dots = new Map<string, string>()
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
    const isPlain = mark === 'none' && line.forks.length === 0
    const dot = isPlain ? `M${cx} ${y + NODE_Y}h0` : ''
    const node = isPlain ? '' : mark !== 'none'
      ? `<circle cx="${cx}" cy="${NODE_Y}" r="9" fill="${color}" opacity=".2"/><circle cx="${cx}" cy="${NODE_Y}" r="4.8" fill="${color}"/><circle cx="${cx}" cy="${NODE_Y}" r="1.7" fill="#fff"/>`
      : `<path d="M${cx} ${NODE_Y - 5}l5 5l-5 5l-5-5z" fill="${color}"/>`
    const day = dateOf(commit.at).slice(5)
    const tag = labels.length > 0
      ? `<tspan fill="${color}" font-weight="600">${esc(cut(labels.join('  '), room - 84, 12))}</tspan>`
      : esc(cut(commit.author, room - 84, 12))
    // 工作树所在的提交，用一串细点把节点和文字连起来。
    const lead = mark === 'none' || left - cx < 34 ? ''
      : `<path d="M${cx + 15} ${NODE_Y}H${left - 9}" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="0 6" opacity=".5"/>`
    const part = `<g id="r${count}" tabindex="0" transform="translate(0 ${y})"><rect/>${lead}${node}<text>${titleOf(cut(commit.subject || '（无说明）', room, 14))}</text><text>${tag}</text><text>${day}</text></g>`
    const shown = files === null ? [] : files.slice(0, files.length > most ? most - 1 : most)
    const isCut = files !== null && files.length >= 200
    const sum = files === null || files.length === 0 ? null : sumLines(files)
    // 清单占到哪里，剩下的位置画增删条形图；文件多时清单优先。
    const top = LIST_FROM - 14 + (LIST_HEAD + shown.length + (files !== null && files.length > shown.length ? 1 : 0)) * LIST_STEP
    const free = detail - 8 - top
    const chart = sum === null ? ''
      : sum.added + sum.removed > 0 ? linesSvg(sum.added, sum.removed, width, top, free)
        : free < 24 ? '' : `<text class="q">${sum.binary > 0 ? '二进制文件不按行计算' : '没有增删任何一行'}</text>`
    const isSplit = chart.includes('新增')
    // 只有一个文件时条形图已经写了行数，不再重复。
    const isSolo = files?.length === 1 && isSplit
    const sizes = (files ?? []).map(({ lines }) => Array.isArray(lines) ? lines[0] + lines[1] : 0)
    const biggest = Math.max(0, ...sizes)
    // 行数一列按最长的留宽，比例条才能上下对齐。
    const column = Math.max(0, ...shown.map(({ lines }) => lines === 'binary' ? 36 : signed(lines).length * 7))
    const long = width < 360 ? 24 : 40
    const hasShares = shown.length > 1 && biggest > 0
    const shares = hasShares ? sharesSvg(shown.map(one => one.lines), biggest, width - column - 8 - long, long) : ''
    const list = shown.map(one => {
      const lines = isSolo ? null : one.lines
      const used = lines === null ? 8 : column + (hasShares ? long + 24 : 14)
      return `<text class="${one.code}">${CODES[one.code] ?? one.code}<tspan x="22">${esc(tail(one.path, width - 22 - used))}</tspan>${countText(lines, width)}</text>`
    }).join('')
    const rest = files === null ? '没有读到这条提交的改动'
      : files.length === 0 ? '没有文件改动'
        : files.length > shown.length ? `还有 ${files.length - shown.length}${isCut ? '+' : ''} 个文件` : ''
    const amount = files === null ? '' : ` · ${files.length}${isCut ? '+' : ''} 个文件${sum !== null && sum.binary > 0 ? `（${sum.binary === files.length ? '都是' : `${sum.binary} 个`}二进制）` : ''}`
    // 画了分行的条形图就不必再写一遍合计；没读全的文件不冒充合计。
    const total = sum === null || isCut || isSplit ? null : [sum.added, sum.removed] as [number, number]
    const spare = width - 84 - amount.length * 9 - signed(total).length * 7
    const panel = `<g id="d${count}"><text>${titleOf(cut(commit.subject || '（无说明）', width, 14))}</text><text>${commit.hash.slice(0, 10)} · ${esc(cut(commit.author, Math.max(48, Math.min(150, spare)), 12))}${amount}${countText(total, width)}</text>${list}${shares}${chart}${rest === '' ? '' : `<text class="q">${rest}</text>`}</g>`
    const rule = `svg:has(#r${count}:hover) #d${count},`
    const pin = `svg:has(#r${count}:focus) #d${count},`
    const cost = part.length + panel.length + rule.length + pin.length + dot.length
    if (size + cost > budget) break
    size += cost
    parts.push(part)
    details.push(panel)
    rules.push(rule)
    pins.push(pin)
    if (isPlain) dots.set(color, (dots.get(color) ?? '') + dot)
    count += 1
  }
  const points = [...dots].map(([color, d]) => `<path d="${d}" stroke="${color}" stroke-width="9.6"/>`).join('')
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
text{font-size:12px}.q,[tabindex] text,[id^=d]>text:nth-of-type(2){fill:#73726c}[tabindex] text:first-of-type,[id^=d]>text:first-of-type{font-size:14px;font-weight:500;fill:#1f1e1d}.k{fill:#8a8982;font-weight:400}${Array.from({ length: most + LIST_HEAD + 1 }, (_, at) => `[id^=d]>text:nth-of-type(${at + 1}){transform:translateY(${LIST_FROM + at * LIST_STEP}px)}`).join('')}
[id^=d] [x="22"]{fill:#3d3d3a;font-family:Consolas,monospace}
/* 位置、大小和颜色都按次序写在这里，不写进每一行：省下的字符能多放几条提交 */
[tabindex] text{transform:translate(${left}px,38px)}[tabindex] text:first-of-type{transform:translate(${left}px,20px)}[tabindex] text:last-of-type{transform:translate(${width - 6}px,38px)}
[tabindex] text:last-of-type,[x="${width}"]{text-anchor:end;font-variant-numeric:tabular-nums}
[id^=d] path{stroke-width:4}path.A{stroke:#2f8a4c}path.D{stroke:#c8412f}
[id^=d] rect{height:8px;rx:4px}.u{x:${BAR_LEFT}px}[id^=d] rect:not([class]){x:${BAR_LEFT}px;width:${width - BAR_LEFT - BAR_RIGHT}px;fill:#8a8a85;fill-opacity:.2}
[tabindex] rect{width:${width}px;height:${ROW_PX - 4}px;rx:8px;fill:#8a8a85;fill-opacity:0}[tabindex]{cursor:pointer;outline:none}[tabindex]:hover rect{fill-opacity:.1}[tabindex]:focus rect{fill:#D97757;fill-opacity:.14}
.M,.T{fill:#a86b00}.A{fill:#2f8a4c}.D{fill:#c8412f}.R,.C{fill:#3d74d6}[id^=d]{user-select:text}
@media(prefers-color-scheme:dark){.k{fill:#94938b}.q,[tabindex] text,[id^=d]>text:nth-of-type(2){fill:#a3a29a}[tabindex] text:first-of-type,[id^=d]>text:first-of-type{fill:#f0eee6}[id^=d] [x="22"]{fill:#d6d4ca}.M,.T{fill:#d9a441}.A{fill:#6cc088}.D{fill:#ec7a68}.R,.C{fill:#85aaf2}path.A{stroke:#6cc088}path.D{stroke:#ec7a68}}
/* --g 从 0 到 1：选中的一条淡入，条形从左边长出来；离开的一条直接收起，时长乘以 0 */
[id^=d]{--g:0;visibility:hidden;opacity:var(--g);transition:visibility 0s .1s,opacity calc(var(--g)*.22s) .1s}
[id^=d] path,.u,.w{transform:scaleX(var(--g));transition:transform calc(var(--g)*.5s) cubic-bezier(.2,.7,.2,1) .1s}
[id^=d] path{transform-box:fill-box}.u{transform-origin:${BAR_LEFT}px 0}
svg:not(:has([tabindex]:hover,[tabindex]:focus,[id^=d]:hover)) #d0{visibility:visible;--g:1}
${rules.join('')}[id^=d]:hover{visibility:visible;--g:1}
svg:has([tabindex]:focus) [id^=d]{visibility:hidden!important;--g:0!important}
${pins.join('')}#none{visibility:visible!important;--g:1!important}
@media(prefers-reduced-motion:reduce){[id^=d],[id^=d] path,.u,.w{transition-duration:0s}}
/* 打开时最上面几条依次浮现；这段是固定的，不影响滚动位置 */
[tabindex]{animation:i .35s ease-out backwards}.l{animation:i .6s ease-out backwards}${Array.from({ length: 11 }, (_, at) => `#r${at + 1}{animation-delay:${(at + 1) * 35}ms}`).join('')}@keyframes i{0%{opacity:0}}@media(prefers-reduced-motion:reduce){[tabindex],.l{animation:none}}
@supports(animation-timeline:scroll()){.p{animation:p linear both;animation-timeline:scroll(root)}.b{animation:b linear both;animation-timeline:scroll(root)}}
@keyframes p{to{transform:translateY(-${travel}px)}}
@keyframes b{to{transform:translateX(${(end - start).toFixed(1)}px)}}
</style><clipPath id="k"><rect y="${HEAD_PX}" width="${width}" height="${view}"/></clipPath><linearGradient id="e" x2="0" y2="1"><stop stop-color="#fff" stop-opacity="0"/><stop offset="${(8 / view).toFixed(4)}" stop-color="#fff"/><stop offset="${(1 - 20 / view).toFixed(4)}" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><mask id="m" maskUnits="userSpaceOnUse" x="0" y="${HEAD_PX}" width="${width}" height="${view}"><rect y="${HEAD_PX}" width="${width}" height="${view}" fill="url(#e)"/></mask><g clip-path="url(#k)" mask="url(#m)"><g class="p"><g transform="translate(0 ${HEAD_PX})"><g class="l" fill="none" stroke-linecap="round">${art}${points}</g>${parts.join('')}${isLast ? '' : `<text class="q" x="${width / 2}" y="${list - 10}" text-anchor="middle">点下方「更早」继续</text>`}</g></g></g>${strip}<rect class="b" x="${(start - 6).toFixed(1)}" y="1.5" width="12" height="${OVERVIEW_PX - 3}" rx="5" fill="#D97757" fill-opacity=".16" stroke="#D97757" stroke-width="1.5"/><text class="q" y="${OVERVIEW_PX + 13}">${dateOf(map.oldestAt).slice(0, 10)}</text><text class="q" x="${width / 2}" y="${OVERVIEW_PX + 13}" text-anchor="middle">${map.isCut ? '最近 ' : ''}${map.count} 个提交</text><text class="q" x="${width}" y="${OVERVIEW_PX + 13}" text-anchor="end">${dateOf(map.newestAt).slice(0, 10)}</text><path d="M0 ${foot + .5}H${width}" stroke="#8a8a85" stroke-opacity=".35"/><g transform="translate(0 ${foot + 4})">${details.join('')}</g></svg>`
  return { source, count }
}
