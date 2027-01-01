import type { Pulls, Tree } from '../types'
import { TINTS } from './graph'
import { leavesOf } from './focus'
import { dot, trace } from './mini'
import type { Blot, Flow } from './mini'
import { WAVE_CSS } from './overview'
import { keyOf, pullOf } from './pulls'

/** now 是现在停在的一步；bad 是卡住了；skip 是这个仓库不需要的一步 */
export type Stage = { name: string; note: string; state: 'done' | 'now' | 'bad' | 'todo' | 'skip' }
export type Progress = {
  /** 依次是提交、推送，查得到 PR 时再加 PR、检查、审查、合并 */
  stages: Stage[]
  /** 现在停在第几步 */
  at: number
  tone: 'go' | 'bad' | 'done' | 'off'
  text: string
  /** 几个提交还没推送 */
  gap: number
  leaves: number
}

const done = (name: string): Stage => ({ name, note: '', state: 'done' })
const skip = (name: string): Stage => ({ name, note: '', state: 'skip' })
const now = (name: string, note: string): Stage => ({ name, note, state: 'now' })
const bad = (name: string, note: string): Stage => ({ name, note, state: 'bad' })
const todo = (name: string): Stage => ({ name, note: '', state: 'todo' })

/** 一个分支走到哪一步了；主分支、游离和读不到的工作树没有进度。 */
export function progressOf(
  tree: Tree, pulls: Pulls | null, base: string | null, remotes: readonly string[],
): Progress | null {
  const { branch, upstream, total } = tree
  if (branch === null || tree.isMissing || tree.problem !== null) return null
  if (base !== null && (branch === base || base.endsWith(`/${branch}`))) return null

  const pull = pullOf(pulls, tree)
  const isAsked = pulls !== null && pulls.at > 0
  // 跟踪着另一个本地分支，或刚从主分支切出来还跟踪着主分支，都不算推送过。
  const isOwn = upstream !== null && remotes.some(one => upstream.startsWith(`${one}/`))
    && upstream !== base && !(base !== null && upstream.endsWith(`/${base}`))
  const isGone = isOwn && tree.toPush === null
  const isPushed = !isGone && (isOwn || pulls?.branches[keyOf(tree)] !== undefined)
  const gap = isOwn ? tree.toPush ?? 0 : isPushed ? 0 : tree.ahead ?? 0
  const hasCommit = isPushed || isGone || pull !== null || tree.ahead === null || tree.ahead > 0
  const waiting = total > 0 ? `${total} 个未提交` : ''
  const leaves = leavesOf(total)
  const finish = (stages: Stage[], tone: Progress['tone'], text: string, at?: number): Progress => {
    const found = stages.findIndex(one => one.state === 'now' || one.state === 'bad')
    return { stages, at: at ?? (found < 0 ? stages.length - 1 : found), tone, text, gap: tone === 'done' ? 0 : gap, leaves }
  }
  const commit: Stage = { name: '提交', note: total > 0 ? `${total} 未提交` : '', state: 'done' }
  const rest = isAsked ? ['PR', '检查', '审查', '合并'].map(todo) : []

  if (pull?.state === 'merged') {
    return finish([
      commit, done('已推送'), done(`PR ${pull.number}`), pull.checks === null ? skip('无检查') : done('检查'),
      pull.review === null ? skip('无需审查') : done('审查'), done('已合并'),
    ], 'done', '已合并')
  }
  if (pull?.state === 'closed') {
    return finish([commit, done('已推送'), now(`PR ${pull.number}`, '已关闭'), ...['检查', '审查', '合并'].map(todo)], 'off', '已关闭')
  }
  if (!hasCommit) return finish([now('提交', total > 0 ? `${total} 未提交` : '还没有'), todo('推送'), ...rest], 'go', waiting || '还没有新提交')
  if (gap > 0 || !isPushed) {
    const note = gap > 0 ? `差 ${gap} 个` : isGone ? '远程已删除' : '还没推送'
    const text = gap > 0 ? `${gap} 个提交还没推送` : isGone ? '远程分支已删除' : '还没推送'
    // 已经有 PR 时保留编号：后面几步是旧代码的结果，不再算数。
    const after = pull === null ? rest : [todo(`PR ${pull.number}`), ...rest.slice(1)]
    return finish([commit, now('推送', note), ...after], 'go', text)
  }
  // 没设置跟踪时数不出差几个，但能看出 PR 里不是本地这份代码，检查结果就不作数。
  if (!isOwn && pull !== null && pull.head !== tree.head) {
    return finish([commit, now('推送', '和 PR 不同'), todo(`PR ${pull.number}`), ...rest.slice(1)], 'go', '本地代码和 PR 里的不同')
  }
  if (!isAsked) return finish([commit, done('已推送')], 'go', '已推送')
  if (pull === null) return finish([commit, done('已推送'), now('PR', '还没创建'), ...rest.slice(1)], 'go', '已推送，还没有 PR')

  const checks = pull.checks === null ? skip('无检查') : pull.checks === 'pass' ? done('检查通过')
    : pull.checks === 'fail' ? bad('检查', '失败') : now('检查', '进行中')
  const review = pull.review === null ? skip('无需审查') : pull.review === 'approved' ? done('已批准')
    : pull.review === 'changes' ? bad('审查', '要求修改') : now('审查', '等待中')
  const isDraft = pull.state === 'draft' && (checks.state === 'done' || checks.state === 'skip')
  const merge = pull.isConflict ? bad('合并', '有冲突') : pull.isSettling ? now('合并', '计算中') : now('合并', '可以合并')
  const stages = [commit, done('已推送'), isDraft ? now(`PR ${pull.number}`, '草稿') : done(`PR ${pull.number}`), checks, review, merge]
  const at = stages.findIndex(one => one.state === 'now' || one.state === 'bad')
  // 只有一处是「现在」；后面卡住的照样标红，还没轮到的先空着。
  const shown = stages.map((one, i) => i > at && one.state === 'now' ? todo(one.name) : one)
  const here = shown[at]
  const text = [
    here === undefined ? '' : at === 3 ? `检查${here.state === 'bad' ? '失败' : '正在跑'}` : at === 4 && here.state === 'now' ? '等待审查' : here.note,
    ...shown.slice(at + 1).filter(one => one.state === 'bad').map(one => one.note),
  ].filter(Boolean).join(' · ')
  return finish(shown, shown.some(one => one.state === 'bad') ? 'bad' : 'go', text, at)
}

const RED = '#D9534F'
const GOLD = '#E0A83A'
const GREY = '#8a8a85'
const TRUNK = TINTS[0]
const colorOf = (tint: number) => TINTS[tint % TINTS.length] ?? TRUNK
const STEPS = 6
const ROOT = { x: 10, y: 40 }
export const VINE_PX = 79
/** 窄到这个间距以下，只写现在这一步的字 */
const TIGHT = 54

const LEAF = 'M0 -5C-3.4 -8 -2.6 -12 0 -14C2.6 -12 3.4 -8 0 -5Z'

/**
 * PR 画成一根枝条：从主干长出，合并时汇回主干。
 * from 是刚才停在第几步（-1 是主干），给出时从那里长到现在的位置；null 表示不播。
 */
export function vineSvg(progress: Progress, tint: number, size: number, from: number | null): { source: string; width: number } {
  const { stages, at, tone } = progress
  const isWhole = stages.length === STEPS
  const gapPx = (size - 44) / STEPS
  const width = isWhole ? size : Math.round(ROOT.x + gapPx * stages.length + 34)
  const color = tone === 'off' ? GREY : colorOf(tint)
  const spots = [ROOT, ...stages.map((_, i) => ({
    x: +(ROOT.x + gapPx * (i + 1)).toFixed(1), y: i === STEPS - 1 ? ROOT.y : i % 2 === 0 ? 21 : 16,
  }))]
  const spot = (i: number) => spots[i + 1] ?? ROOT
  const curve = (a: number, b: number) => {
    let d = `M${spot(a).x} ${spot(a).y}`
    for (let i = a + 1; i <= b; i += 1) {
      const [p, q] = [spot(i - 1), spot(i)]
      const middle = ((p.x + q.x) / 2).toFixed(1)
      d += `C${middle} ${p.y} ${middle} ${q.y} ${q.x} ${q.y}`
    }
    return d
  }
  const glow = (d: string, stroke: string, wide: number) =>
    `<path d="${d}" stroke="${stroke}" stroke-width="${(wide * 3.4).toFixed(1)}" opacity=".13"/><path d="${d}" stroke="${stroke}" stroke-width="${wide}"/>`
  const leaf = (x: number, y: number, turn: number, tone: string, isSwaying: boolean) =>
    `<g transform="translate(${x} ${y}) rotate(${turn})"><path${isSwaying ? ' class="leaf"' : ''} d="${LEAF}" fill="${tone}"/></g>`

  // 空心的点要露出底色，所以在线上挖洞，深色浅色都适用。
  const holes: string[] = []
  const lines: string[] = []
  const grown: string[] = []
  const marks: string[] = []
  if (isWhole) lines.push(glow(`M2 ${ROOT.y}H${width - 2}`, TRUNK, 2.6))
  if (at < stages.length - 1) {
    lines.push(`<path d="${curve(at, stages.length - 1)}" stroke="${color}" stroke-width="2" stroke-dasharray="1 6" opacity=".6"/>`)
  }
  grown.push(glow(curve(-1, at), tone === 'off' ? GREY : 'url(#v)', 2.6))
  const here = stages[at]
  const isMoving = here?.state === 'now' && tone !== 'off'
  if (isMoving) lines.push(`<path class="sap" d="${curve(at - 1, at)}" stroke="${TRUNK}" stroke-width="3" stroke-dasharray="6 26"/>`)

  // 没推送的提交是空心珠，最多画 4 颗。
  const beads = at === 1 ? Math.min(progress.gap, 4) : 0
  for (let i = 1; i <= beads; i += 1) {
    const [p, q] = [spot(0), spot(1)]
    const t = i / (beads + 1)
    // 两点之间是对称的曲线，横竖各按同一个参数算。
    const u = 1 - t
    const x = (u ** 3 * p.x + 1.5 * u * t * (p.x + q.x) * (u + t) + t ** 3 * q.x).toFixed(1)
    const y = (p.y * (u ** 3 + 3 * u * u * t) + q.y * (3 * u * t * t + t ** 3)).toFixed(1)
    holes.push(`<circle cx="${x}" cy="${y}" r="2.8"/>`)
    marks.push(`<circle cx="${x}" cy="${y}" r="2.8" stroke="${color}" stroke-width="1.5"/>`)
  }

  stages.forEach((one, i) => {
    const { x, y } = spot(i)
    const isEnd = i === STEPS - 1
    if (one.state === 'skip') marks.push(`<circle cx="${x}" cy="${y}" r="2.3" fill="${color}"/>`)
    else if (one.state === 'todo') {
      holes.push(`<circle cx="${x}" cy="${y}" r="4"/>`)
      marks.push(`<circle cx="${x}" cy="${y}" r="4" stroke="${isEnd ? TRUNK : color}" stroke-width="1.6" opacity=".75"/>`)
    } else if (one.state === 'bad') {
      // 卡住的一步旁边垂下一片枯叶。
      marks.push(`<circle cx="${x}" cy="${y}" r="9.5" fill="${RED}" opacity=".18"/>`, leaf(x, y, isEnd ? 105 : 152, '#A98B5B', false),
        `<circle cx="${x}" cy="${y}" r="5.2" fill="${RED}"/><path d="M${x - 2} ${y - 2}l4 4m0-4l-4 4" stroke="#fff" stroke-width="1.5"/>`)
    } else if (one.state === 'now') {
      marks.push(isMoving
        ? `<circle class="w" cx="${x}" cy="${y}" r="4"/><circle class="w late" cx="${x}" cy="${y}" r="4"/>` : '',
      `<circle cx="${x}" cy="${y}" r="9.5" fill="${tone === 'off' ? GREY : TRUNK}" opacity=".18"/><circle cx="${x}" cy="${y}" r="5.2" fill="${tone === 'off' ? GREY : TRUNK}"/><circle cx="${x}" cy="${y}" r="1.8" fill="#fff"/>`)
    } else if (isEnd) {
      const petals = [0, 72, 144, 216, 288].map(turn =>
        `<ellipse cx="${x}" cy="${y - 6.2}" rx="3.3" ry="4.8" fill="${GOLD}" transform="rotate(${turn} ${x} ${y})"/>`).join('')
      marks.push(`<g class="bloom">${petals}<circle cx="${x}" cy="${y}" r="3.7" fill="${TRUNK}"/></g>`)
    } else marks.push(`<circle cx="${x}" cy="${y}" r="4.6" fill="${color}"/>`)
  })
  const first = spot(0)
  const turns = [-24, 24, -62, 62].slice(0, tone === 'done' ? 0 : progress.leaves)
  marks.push(...turns.map(turn => leaf(first.x, first.y, turn, GOLD, at === 0 && isMoving)))

  const words = stages.map((one, i) => {
    if (gapPx < TIGHT && i !== at) return ''
    const look = one.state === 'bad' ? 'b' : i !== at || tone === 'off' ? 'q' : tone === 'done' ? 'g' : one.state === 'now' ? 'h' : 'q'
    const { x } = spot(i)
    return `<text class="${look}" x="${x}" y="62">${one.name}</text>`
      + (one.note === '' ? '' : `<text class="${look}" x="${x}" y="75">${one.note}</text>`)
  }).join('')

  const isGrowing = from !== null && from < at
  const left = isGrowing ? Math.round((1 - spot(from).x / spot(at).x) * 100) : 0
  const { x: endX, y: endY } = spot(STEPS - 1)
  const style = `<style>text{font:11px system-ui,"PingFang SC","Microsoft YaHei",sans-serif;text-anchor:middle;stroke:none}.q{fill:#73726c}.h{fill:#b9532f;font-weight:600}.b{fill:#c23b36;font-weight:600}.g{fill:#2f7d4a;font-weight:600}@media(prefers-color-scheme:dark){.q{fill:#a3a29a}.h{fill:#e58d6f}.b{fill:#ec7a76}.g{fill:#6cc088}}`
    + (isMoving ? `.sap{animation:s 1.5s linear infinite}@keyframes s{to{stroke-dashoffset:-32}}.leaf{animation:l 2.6s ease-in-out infinite}@keyframes l{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(6deg)}}${WAVE_CSS}` : '')
    + (isGrowing ? `.grow{animation:gr .7s cubic-bezier(.3,.1,.2,1) backwards}@keyframes gr{0%{clip-path:inset(-20px ${left}% -20px -20px)}100%{clip-path:inset(-20px)}}.bloom{transform-origin:${endX}px ${endY}px;animation:bl .6s .55s cubic-bezier(.3,1.6,.5,1) backwards}@keyframes bl{0%{transform:scale(0) rotate(-60deg)}}` : '')
    + '@media(prefers-reduced-motion:reduce){.sap,.leaf,.grow,.bloom{animation:none}}</style>'
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${VINE_PX}" viewBox="0 0 ${width} ${VINE_PX}">${style}<defs>`
    + `<linearGradient id="v" gradientUnits="userSpaceOnUse" x1="${ROOT.x}" y1="0" x2="${endX}" y2="0"><stop stop-color="${TRUNK}"/><stop offset=".14" stop-color="${color}"/><stop offset=".84" stop-color="${color}"/><stop offset="1" stop-color="${isWhole ? TRUNK : color}"/></linearGradient>`
    + `<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${VINE_PX}"><rect width="${width}" height="${VINE_PX}" fill="#fff"/><g fill="#000">${holes.join('')}</g></mask></defs>`
    + `<g fill="none" stroke-linecap="round"><g mask="url(#m)"><g class="grow">${grown.join('')}</g>${lines.join('')}</g>${marks.join('')}</g>${words}</svg>`
  return { source, width }
}

export const vineAlt = ({ stages, at, text }: Progress) => `推送进度：第 ${at + 1} 步，共 ${stages.length} 步，${text}`

type Ink = 'branch' | 'trunk' | 'error' | 'quiet'
/** 终端里的枝条：◆ 是主干，实线走过、虚线没走到。 */
export function vineCells({ stages, at, tone }: Progress): { text: string; ink: Ink }[] {
  const cells: { text: string; ink: Ink }[] = [{ text: '◆', ink: 'trunk' }]
  const own: Ink = tone === 'off' ? 'quiet' : 'branch'
  stages.forEach((one, i) => {
    cells.push({ text: i <= at ? '━' : '┄', ink: i <= at ? own : 'quiet' })
    const isEnd = i === STEPS - 1
    cells.push(one.state === 'bad' ? { text: '✕', ink: 'error' }
      : one.state === 'now' ? { text: '◉', ink: tone === 'off' ? 'quiet' : 'trunk' }
        : one.state === 'todo' ? { text: isEnd ? '◇' : '○', ink: 'quiet' }
          : one.state === 'skip' ? { text: '·', ink: own } : { text: isEnd ? '◆' : '●', ink: isEnd ? 'trunk' : own })
  })
  return cells
}

/** 小窗里枝条占多高，单位是像素 */
export const MINI_PX = 40
/** 小窗只能画色块：同样从橙色主干长出，没走到的部分画成小点；flow 是流向现在这一步的光点。 */
export function vineBlots(
  { stages, at, tone }: Progress, tint: number, width: number,
): { art: Blot[]; flow: Flow } {
  const color = tone === 'off' ? GREY : colorOf(tint)
  const isWhole = stages.length === STEPS
  const root = { x: 6, y: MINI_PX - 8 }
  const step = (width - 28) / STEPS
  const spot = (i: number) => i < 0 ? root : {
    x: Math.round(root.x + step * (i + 1)), y: i === STEPS - 1 ? root.y : i % 2 === 0 ? 14 : 10,
  }
  /** 从第 i - 1 步走到第 i 步的曲线上，走了 t 时的位置 */
  const along = (i: number, t: number): [number, number] => {
    const [p, q] = [spot(i - 1), spot(i)]
    const u = 1 - t
    const middle = (p.x + q.x) / 2
    return [
      +(u ** 3 * p.x + 3 * u * t * middle + t ** 3 * q.x).toFixed(2),
      +(p.y * (u ** 3 + 3 * u * u * t) + q.y * (3 * u * t * t + t ** 3)).toFixed(2),
    ]
  }
  const curve = (i: number) => {
    const [p, q] = [spot(i - 1), spot(i)]
    const middle = (p.x + q.x) / 2
    return `M${p.x} ${p.y}C${middle} ${p.y} ${middle} ${q.y} ${q.x} ${q.y}`
  }
  const line = (d: string, stroke: string) => `<path d="${d}" stroke="${stroke}" stroke-width="2"/>`
  const art = trace(
    (isWhole ? line(`M2 ${root.y}L${Math.round(width - 4)} ${root.y}`, TRUNK) : '')
      + stages.slice(0, at + 1).map((_, i) => line(curve(i), color)).join(''),
    { x: width, y: MINI_PX },
  )
  for (let i = at + 1; i < stages.length; i += 1) {
    for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) {
      const [x, y] = along(i, t)
      art.push([x - 0.75, y - 0.75, 1.5, 1.5, color])
    }
  }
  stages.forEach((one, i) => {
    const here = spot(i)
    const isEnd = i === STEPS - 1
    if (one.state === 'todo') art.push(...dot(here, 4, isEnd ? TRUNK : color), ...dot(here, 2.5, 'inverseText'))
    else if (one.state === 'skip') art.push(...dot(here, 2, color))
    else if (one.state === 'bad') art.push(...dot(here, 5, RED))
    else if (one.state === 'now') art.push(...dot(here, 5, tone === 'off' ? GREY : TRUNK), ...dot(here, 2, 'inverseText'))
    else art.push(...dot(here, isEnd ? 5 : 4, isEnd ? GOLD : color), ...(isEnd ? dot(here, 2, TRUNK) : []))
  })
  const end = spot(at)
  return { art, flow: { path: Array.from({ length: 16 }, (_, i) => along(at, i / 15)), at: [end.x, end.y] } }
}
