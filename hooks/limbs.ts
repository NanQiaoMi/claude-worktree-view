import type { Tree } from '../types'
import { isTrunk, leavesOf } from './focus'
import { TINTS } from './graph'
import { WAVE_CSS } from './overview'
import type { Cell } from './graph'

/** 一根枝条在图里的位置。depth 0 是主干，数字越大越靠右。 */
export type Limb = {
  tree: Tree | null
  depth: number
  tint: number
  parentTint: number
  /** 需要整行贯穿的外层竖线：level 是列，tint 是颜色 */
  guides: { level: number; tint: number }[]
  /** 父枝在本行接口以上是否还有线（上方还有别的枝条） */
  isParentAbove: boolean
  /** 上方有从本枝长出去的子枝 */
  hasChildren: boolean
  isLast: boolean
}

/**
 * 主干在最上面，其他工作树按分叉点从新到旧往下排；
 * 从别的工作树长出来的，排在它上方并再错开一级，像枝条向上生长。
 * 给出 focus 时，它所在的那一枝排到最前，打开面板就能看到。
 */
export function arrange(trees: readonly Tree[], base: string | null, focus: string | null = null): Limb[] {
  const trunk = trees.find(one => isTrunk(one, base)) ?? (base === null ? trees[0] : undefined) ?? null
  const tints = new Map(trees.filter(one => one !== trunk)
    .map((one, at) => [one.path, 1 + (at % (TINTS.length - 1))]))
  // 突出的那个，以及它从谁长出来
  const first = new Set<string>()
  for (let at = focus; at !== null && !first.has(at);) {
    first.add(at)
    at = trees.find(one => one.path === at)?.parent ?? null
  }
  const childrenOf = (path: string | null) => trees
    .filter(one => one !== trunk && (one.parent === trunk?.path ? null : one.parent) === path)
    .sort((a, b) =>
      Number(first.has(b.path)) - Number(first.has(a.path))
      || (a.behind ?? 0) - (b.behind ?? 0) || (b.ahead ?? 0) - (a.ahead ?? 0)
      || a.path.localeCompare(b.path))

  const limbs: Limb[] = [{
    tree: trunk, depth: 0, tint: 0, parentTint: 0, guides: [], isParentAbove: false,
    hasChildren: false, isLast: false,
  }]
  const grow = (
    path: string | null, depth: number, parentTint: number, guides: Limb['guides'],
  ) => {
    childrenOf(path).forEach((tree, at) => {
      const tint = tints.get(tree.path) ?? 1
      // 主干始终贯穿；其他父枝只有在上方已有兄弟时才有线。
      const isParentAbove = depth === 1 || at > 0
      const own = isParentAbove ? [...guides, { level: depth - 1, tint: parentTint }] : guides
      grow(tree.path, depth + 1, tint, own)
      limbs.push({
        tree, depth, tint, parentTint, guides, isParentAbove,
        hasChildren: trees.some(one => one.parent === tree.path), isLast: false,
      })
    })
  }
  grow(null, 1, 0, [])
  const last = limbs.at(-1)
  if (last !== undefined) last.isLast = true
  return limbs
}

/** 拿掉一些工作树后，把接在它们上面的改接到更下面的一根，图才不会断 */
export function without(trees: readonly Tree[], hidden: readonly Tree[]): Tree[] {
  const paths = new Map(hidden.map(one => [one.path, one.parent]))
  return trees.filter(one => !paths.has(one.path)).map(one => {
    let { parent } = one
    // 接在谁上面不会绕圈；多走几步也只是保险。
    for (let i = 0; parent !== null && paths.has(parent) && i <= hidden.length; i += 1) parent = paths.get(parent) ?? null
    return parent === one.parent ? one : { ...one, parent }
  })
}

const STEP = 24
const LEFT = 13
export const LIMB_PX = 900
/** 节点所在高度，与第一行文字对齐 */
export const LIMB_NODE = 15
/** 枝条从父枝长出的高度：太矮就弯不出弧度，小珠也会挤在一起；要在这个分支自己的高度里画完 */
const ROOT = 56
/** 每个分支至少多高；最后一个多留一点，主干才有地方渐隐 */
export const limbRow = (isLast: boolean) => isLast ? 76 : 60

export const limbWidth = (depth: number) => LEFT + depth * STEP + 13
const xOf = (level: number) => LEFT + level * STEP
const colorOf = (tint: number) => TINTS[tint % TINTS.length] ?? TINTS[0]

type Look = { isLive: boolean; isCurrent: boolean; health: 'good' | 'bad'
  /** 刚打开这一页：第几个长出来；null 表示不播 */
  order?: number | null
  /** 刚刚有了新提交，节点绽开一圈绿光 */
  isNew?: boolean
  /** 刚新增的长出来，刚移除的缩回去；只动自己的枝条，主干和旁边的线不断开 */
  shift?: 'in' | 'out' | null
}

export function limbSvg(limb: Limb, look: Look): string {
  const root = ROOT
  const { tree, depth } = limb
  const width = limbWidth(depth)
  const x = xOf(depth)
  const color = colorOf(limb.tint)
  const parentColor = colorOf(limb.parentTint)
  const parts: string[] = []
  const line = (d: string, stroke: string, size: number, extra = '') => {
    parts.push(
      `<path d="${d}" stroke="${stroke}" stroke-width="${size * 3.4}" opacity=".13"${extra}/>`,
      `<path d="${d}" stroke="${stroke}" stroke-width="${size}"${extra}/>`,
    )
  }

  const order = look.order ?? null
  const shift = order === null ? look.shift ?? null : null
  const isMoving = order !== null || shift !== null
  const group = (name: string) => { if (isMoving) parts.push(`<g class="${name}">`) }
  const end = () => { if (isMoving) parts.push('</g>') }

  group('tk')
  // 主干：顶端从节点开始，最后一行渐隐，像伸进土里的根。
  if (depth === 0) line(`M${x} ${LIMB_NODE}V${LIMB_PX}`, color, 3)
  else line(`M${xOf(0)} 0V${limb.isLast ? root + 20 : LIMB_PX}`, limb.isLast ? 'url(#root)' : TINTS[0], 3)
  for (const guide of limb.guides) {
    if (guide.level > 0) line(`M${xOf(guide.level)} 0V${LIMB_PX}`, colorOf(guide.tint), 2)
  }

  if (depth > 0) {
    const from = xOf(depth - 1)
    if (depth > 1) line(`M${from} ${limb.isParentAbove ? 0 : root}V${LIMB_PX}`, parentColor, 2)
    if (limb.hasChildren) line(`M${x} 0V${LIMB_NODE}`, color, 2)
    end()
    group('br')
    const y1 = root - 19
    const y2 = root - 19
    const curve = `M${from} ${root}C${from} ${y1} ${x} ${y2} ${x} ${LIMB_NODE}`
    // 没有自己的提交时只是停在主干历史上的一个位置，用虚线表示。
    const hasOwn = (tree?.ahead ?? 0) > 0
    line(curve, 'url(#grow)', 2.2, hasOwn ? '' : ' stroke-dasharray="1 5"')
    if (look.isLive) {
      parts.push(`<path class="sap" d="${curve}" stroke="${TINTS[0]}" stroke-width="3" stroke-dasharray="6 26"/>`)
    }
    const at = (t: number) => {
      const u = 1 - t
      return {
        x: u ** 3 * from + 3 * u * u * t * from + 3 * u * t * t * x + t ** 3 * x,
        y: u ** 3 * root + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * LIMB_NODE,
      }
    }
    // 小珠：领先主分支的提交，最多画 5 颗。
    const beads = Math.min(tree?.ahead ?? 0, 5)
    for (let i = 1; i <= beads; i += 1) {
      const spot = at((i / (beads + 1)) * 0.8 + 0.06)
      parts.push(`<circle cx="${spot.x.toFixed(1)}" cy="${spot.y.toFixed(1)}" r="1.7" fill="${color}"/>`)
    }
  }

  end()
  group('nd')
  // 叶片：未提交的改动。
  const leaves = leavesOf(tree?.total ?? 0)
  const spots = [[-24, 1], [24, 1], [-62, 0.86], [62, 0.86]] as const
  for (const [turn, size] of spots.slice(0, leaves)) {
    parts.push(`<g transform="translate(${x} ${LIMB_NODE}) rotate(${turn}) scale(${size})"><path${look.isLive ? ' class="leaf"' : ''} d="M0 -5C-3.4 -8 -2.6 -12 0 -14C2.6 -12 3.4 -8 0 -5Z" fill="#E0A83A"/></g>`)
  }

  const core = look.health === 'bad' ? '#D9534F' : look.isLive || look.isCurrent ? TINTS[0] : color
  const wave = `<circle class="w" cx="${x}" cy="${LIMB_NODE}" r="4"/><circle class="w late" cx="${x}" cy="${LIMB_NODE}" r="4"/>`
  const halo = look.isLive ? wave : `<circle cx="${x}" cy="${LIMB_NODE}" r="9" fill="${core}" opacity=".2"/>`
  parts.push(look.isLive || look.isCurrent ? halo : '')
  parts.push(tree?.isMain || tree === null
    ? `<path d="M${x} ${LIMB_NODE - 6}L${x + 6} ${LIMB_NODE}L${x} ${LIMB_NODE + 6}L${x - 6} ${LIMB_NODE}Z" fill="${core}"/>`
    : `<circle cx="${x}" cy="${LIMB_NODE}" r="4.8" fill="${core}"/>`)
  if (look.isCurrent) parts.push(`<circle cx="${x}" cy="${LIMB_NODE}" r="1.7" fill="#fff"/>`)

  const isBlooming = look.isNew === true || shift === 'in'
  if (isBlooming) {
    const ring = `cx="${x}" cy="${LIMB_NODE}" r="5" stroke="#4FAE6E" stroke-width="1.8"`
    parts.push(`<circle class="bu" ${ring}/><circle class="bu late" ${ring}/>`)
  }
  end()

  const wait = (order ?? 0) * 0.09
  const enter = order === null ? '' : `<style>.tk{animation:tk .3s ${wait.toFixed(2)}s linear backwards}.br{animation:br .45s ${(wait + 0.15).toFixed(2)}s ease-out backwards}.nd{transform-origin:${x}px ${LIMB_NODE}px;animation:nd .4s ${(depth === 0 ? 0 : wait + 0.45).toFixed(2)}s cubic-bezier(.3,1.6,.5,1) backwards}@keyframes tk{0%{clip-path:inset(0 -20px 100% -20px)}99%{clip-path:inset(0 -20px 70% -20px)}100%{clip-path:inset(0 -20px 0 -20px)}}@keyframes br{0%{clip-path:inset(100% -20px -20px -20px)}100%{clip-path:inset(-20px)}}@keyframes nd{0%{transform:scale(0)}}@media(prefers-reduced-motion:reduce){.tk,.br,.nd{animation:none}}</style>`
  const spot = `transform-origin:${x}px ${LIMB_NODE}px`
  const calm = '@media(prefers-reduced-motion:reduce)'
  const move = shift === 'in'
    ? `<style>.br{animation:br .5s ease-out backwards}.nd{${spot};animation:nd .4s .36s cubic-bezier(.3,1.6,.5,1) backwards}@keyframes br{0%{clip-path:inset(100% -20px -20px -20px)}100%{clip-path:inset(-20px)}}@keyframes nd{0%{transform:scale(0)}}${calm}{.br,.nd{animation:none}}</style>`
    : shift === 'out'
      ? `<style>.nd{${spot};animation:nd .25s .3s ease-in forwards}.nd *{animation:g .25s forwards}.br{animation:br .35s .4s ease-in forwards}@keyframes g{to{fill:#8a8a85}}@keyframes nd{to{transform:scale(0)}}@keyframes br{0%{clip-path:inset(-20px)}100%{clip-path:inset(100% -20px -20px -20px)}}${calm}{.nd,.br{display:none}}</style>`
      : ''
  // 新增的只绽开一次，等节点弹出来再开始。
  const [late, times] = shift === 'in' ? [0.6, 1] : [0, 2]
  const bloom = isBlooming ? `<style>.bu{transform-origin:${x}px ${LIMB_NODE}px;opacity:0;animation:bu 1.1s ${late}s ease-out ${times}}.bu.late{animation-delay:${late + 0.25}s}@keyframes bu{0%{transform:scale(1);opacity:.9}100%{transform:scale(3);opacity:0}}@media(prefers-reduced-motion:reduce){.bu{animation:none}}</style>` : ''
  const style = look.isLive
    ? '<style>.sap{animation:s 1.5s linear infinite}.leaf{transform-origin:0 0;animation:l 2.6s ease-in-out infinite}@keyframes s{to{stroke-dashoffset:-32}}@keyframes l{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(6deg)}}@media(prefers-reduced-motion:reduce){.sap,.leaf{animation:none}}' + WAVE_CSS + '</style>'
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${LIMB_PX}" viewBox="0 0 ${width} ${LIMB_PX}">${style}${enter}${move}${bloom}<defs>`
    + `<linearGradient id="grow" gradientUnits="userSpaceOnUse" x1="0" y1="${root}" x2="0" y2="${LIMB_NODE}"><stop stop-color="${parentColor}"/><stop offset=".6" stop-color="${color}"/></linearGradient>`
    + `<linearGradient id="root" gradientUnits="userSpaceOnUse" x1="0" y1="${root - 6}" x2="0" y2="${root + 18}"><stop stop-color="${TINTS[0]}"/><stop offset="1" stop-color="${TINTS[0]}" stop-opacity="0"/></linearGradient>`
    + `</defs><g fill="none" stroke-linecap="round">${parts.join('')}</g></svg>`
}

/** 终端里的枝条：first 是名字那一行，rest 是下面各行的延续线。 */
export function limbCells(limb: Limb, node: string): { first: Cell[]; rest: Cell[] } {
  const blank = (): Cell[] =>
    Array.from({ length: limb.depth * 3 + 2 }, () => ({ text: ' ', tint: 0 }))
  const first = blank()
  const rest = blank()
  for (const guide of limb.guides) {
    first[guide.level * 3] = { text: '│', tint: guide.tint }
    rest[guide.level * 3] = { text: '│', tint: guide.tint }
  }
  if (limb.depth > 0) {
    const from = (limb.depth - 1) * 3
    if (limb.depth > 1) {
      first[0] = { text: '│', tint: 0 }
      rest[0] = { text: limb.isLast ? ' ' : '│', tint: 0 }
    }
    first[from] = {
      text: limb.isLast ? '╰' : limb.isParentAbove ? '├' : '╭', tint: limb.parentTint,
    }
    first[from + 1] = { text: '─', tint: limb.tint }
    first[from + 2] = { text: '─', tint: limb.tint }
    rest[from] = { text: limb.isLast ? ' ' : '│', tint: limb.parentTint }
  } else if (!limb.isLast) {
    rest[0] = { text: '│', tint: 0 }
  }
  first[limb.depth * 3] = { text: node, tint: limb.tint }
  return { first, rest }
}
