import type { Pulls, Tree } from '../types'
import { TINTS } from './graph'
import { isTrunk, leavesOf } from './focus'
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
  /** 比主分支多出几个提交 */
  commits: number
  /** 有 PR 时画检查、审查、合并；没有时画提交怎么走到 GitHub */
  hasPull: boolean
  /** 查过 PR；没查过时不知道有没有，不能说「可以开 PR」 */
  isAsked: boolean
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
  if (isTrunk(tree, base)) return null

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
    return { stages, at: at ?? (found < 0 ? stages.length - 1 : found), tone, text, gap: tone === 'done' ? 0 : gap, leaves,
      commits: Math.max(tree.ahead ?? 0, gap), hasPull: pull !== null, isAsked }
  }
  const commit: Stage = { name: '提交', note: total > 0 ? `${total} 未提交` : '', state: 'done' }
  const rest = isAsked ? ['PR', '检查', '审查', '合并'].map(todo) : []

  if (pull?.state === 'merged') {
    return finish([
      commit, done('已推送'), done(`PR ${pull.number}`),
      // 合并了不等于都通过了：没通过的只留小点，不打勾。
      pull.checks === null ? skip('无检查') : pull.checks === 'pass' ? done('检查通过') : skip(pull.checks === 'fail' ? '检查没过' : '检查没完'),
      pull.review === null ? skip('无需审查') : pull.review === 'approved' ? done('已批准') : skip('没有批准'), done('已合并'),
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
  // 没有比主分支多出来的提交，开不了 PR。
  if (pull === null && tree.ahead === 0) return finish([commit, done('已推送')], 'go', '已推送，没有新提交')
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
const WORDS_CSS = `.q{fill:#73726c}.h{fill:#b9532f;font-weight:600}.b{fill:#c23b36;font-weight:600}.g{fill:#2f7d4a;font-weight:600}@media(prefers-color-scheme:dark){.q{fill:#a3a29a}.h{fill:#e58d6f}.b{fill:#ec7a76}.g{fill:#6cc088}}`
/** 枝条和主干所在的高度 */
const TOP = 24
const LOW = 52
const WORDS_Y = 77
const VINE_PX = 86
/** 珠子最多画几颗，准确的数写在下面 */
const MOST_BEADS = 10
/** 窄到这个宽度以下，只写现在这一步和卡住的字 */
const NARROW = 230

const LEAF = 'M0 -5C-3.4 -8 -2.6 -12 0 -14C2.6 -12 3.4 -8 0 -5Z'
const CLOUD = 'M8 20.5a6 6 0 0 1-.6-11.9A8 8 0 0 1 22.6 8 6.3 6.3 0 0 1 22.5 20.5Z'
const ICON = {
  check: 'M-4 .3l2.8 2.8L4.2 -3',
  review: 'M-5.4 0C-3.4 -3.6 3.4 -3.6 5.4 0C3.4 3.6 -3.4 3.6 -5.4 0ZM0 -1.1a1.1 1.1 0 1 0 .01 0',
  merge: 'M-3 -4.2V4.2M-3 -2.4C-3 1 0 1.4 3.2 1.4',
  bad: 'M-3.2 -3.2L3.2 3.2M3.2 -3.2L-3.2 3.2',
} as const

const glow = (d: string, stroke: string, wide: number) =>
  `<path d="${d}" stroke="${stroke}" stroke-width="${(wide * 3.4).toFixed(1)}" opacity=".13"/><path d="${d}" stroke="${stroke}" stroke-width="${wide}"/>`
const ahead = (d: string, stroke: string) =>
  `<path d="${d}" stroke="${stroke}" stroke-width="2" stroke-dasharray="1 6" opacity=".6"/>`
const sap = (d: string) =>
  `<path class="sap" d="${d}" stroke="${TRUNK}" stroke-width="3" stroke-dasharray="6 26"/>`
/** GitHub 画成一朵云：推送完是实心打勾，没推送时是空心的向上箭头 */
const cloud = (x: number, color: string, isDone: boolean) =>
  `<g transform="translate(${x - 15} ${TOP - 12})"><path d="${CLOUD}"${isDone ? ` fill="${color}"` : ''} stroke="${color}" stroke-width="1.7"/>`
  + (isDone ? '<path d="M11.4 13.8l2.6 2.6 4.8-5" stroke="#fff" stroke-width="1.8"/>'
    : `<path d="M15 17V11m-2.8 2.6L15 10.8l2.8 2.8" stroke="${color}" stroke-width="1.6"/>`) + '</g>'
const wave = (x: number, y: number, r = 5) =>
  `<circle class="w" cx="${x}" cy="${y}" r="${r}"/><circle class="w late" cx="${x}" cy="${y}" r="${r}"/>`

/** 一张图里的几层：holes 在线上挖洞露出底色，深色浅色都适用 */
type Layers = { holes: string[]; lines: string[]; grown: string[]; marks: string[]; words: string[] }
const layers = (): Layers => ({ holes: [], lines: [], grown: [], marks: [], words: [] })
const word = (x: number, look: string, text: string, side: 'start' | 'middle' | 'end' = 'middle') =>
  `<text class="${look}" x="${x}" y="${WORDS_Y}" text-anchor="${side}">${text}</text>`

/** 几颗珠子是空心的。提交多时按比例画；只要有推送过的和没推送的，两种都看得到。 */
function hollowOf({ stages, gap, commits }: Progress, beads: number): number {
  if (stages[1]?.state === 'done') return 0
  // 数不出差几个（例如远程分支已删除）时，都当作还在本机。
  if (gap === 0 || gap >= commits) return beads
  return Math.max(1, Math.min(beads - 1, Math.round((gap / commits) * beads)))
}

/** 开 PR 之前：珠子是提交，空心的还在本机；右边的云是 GitHub。返回每一步的横坐标。 */
function drawBefore(into: Layers, progress: Progress, color: string, size: number): number[] {
  const { at, stages, gap, commits, leaves, isAsked } = progress
  const { holes, lines, grown, marks, words } = into
  const isNone = at === 0
  const isAll = !isNone && stages[1]?.state === 'done'
  const canOpen = isAll && stages.length > 2 && isAsked
  const from = 58
  const tip = isNone ? from + 4 : Math.round(size * (isAll ? 0.6 : 0.66))
  const far = size - 22
  const rise = `M12 ${LOW}C34 ${LOW} 32 ${TOP} ${from} ${TOP}H${tip}`
  if (isNone) lines.push(ahead(rise, color))
  else {
    grown.push(glow(rise, 'url(#v)', 2.6))
    const beads = Math.min(commits, MOST_BEADS)
    const hollow = hollowOf(progress, beads)
    const end = tip - (isAll ? 24 : 15)
    for (let i = 0; i < beads; i += 1) {
      const x = +(from + (end - from) * (beads === 1 ? 0.5 : i / (beads - 1))).toFixed(1)
      const isHollow = i >= beads - hollow
      if (isHollow) holes.push(`<circle cx="${x}" cy="${TOP}" r="3.4"/>`)
      marks.push(`<circle class="${isHollow ? 'new' : 'old'}" cx="${x}" cy="${TOP}" r="3.5"${isHollow ? '' : ` fill="${color}"`} stroke="${color}" stroke-width="1.6"/>`)
    }
  }
  const sprout = (x: number) => [-24, 24, -62, 62].slice(0, leaves).map(turn =>
    `<g transform="translate(${x} ${TOP}) rotate(${turn})"><path class="leaf" d="${LEAF}" fill="${GOLD}"/></g>`).join('')
  if (isAll) {
    // 推送完又有没提交的改动：叶片长在第一颗珠子上。
    if (leaves > 0) marks.push(sprout(from))
    marks.push(cloud(tip, color, true))
    if (canOpen) {
      lines.push(ahead(`M${tip + 20} ${TOP}H${far - 12}`, color), sap(`M${tip + 20} ${TOP}H${far - 12}`))
      marks.push(wave(far, TOP), `<circle cx="${far}" cy="${TOP}" r="5.5" stroke="${TRUNK}" stroke-width="1.8"/>`)
    }
    words.push(word(12, 'g', commits > 0 ? `${commits} 个提交已推送` : '已推送', 'start'),
      canOpen ? word(size - 2, 'h', '可以开 PR 了', 'end') : commits === 0 ? word(size - 2, 'q', '没有新提交', 'end') : '')
    return [from, tip, far]
  }
  if (!isNone) {
    const hop = `M${tip + 13} ${TOP - 2}C${tip + 30} ${TOP - 13} ${far - 34} ${TOP - 13} ${far - 18} ${TOP - 4}`
    lines.push(ahead(hop, TRUNK), sap(hop))
    marks.push(cloud(far, GREY, false))
    if (gap > 0) words.push(word(size - 2, 'q', '等待推送', 'end'))
  }
  marks.push(wave(tip, TOP), sprout(tip),
    `<circle cx="${tip}" cy="${TOP}" r="9.5" fill="${TRUNK}" opacity=".18"/><circle cx="${tip}" cy="${TOP}" r="5.2" fill="${TRUNK}"/><circle cx="${tip}" cy="${TOP}" r="1.8" fill="#fff"/>`)
  words.push(word(12, 'h', isNone ? '还没有新提交' : gap > 0 ? `${gap} 个提交还在本机` : progress.text, 'start'))
  return [tip, tip, far]
}

/** 开 PR 之后：从云接着走过检查、审查，合并时汇回主干。返回每一步的横坐标。 */
function drawAfter(into: Layers, progress: Progress, tint: string, size: number): number[] {
  const { at, stages, tone } = progress
  const { holes, lines, grown, marks, words } = into
  const color = tone === 'off' ? GREY : tint
  const start = Math.round(size * 0.2)
  const spots = [Math.round(size * 0.43), Math.round(size * 0.66), size - 32] as const
  const ends = [start, ...spots]
  const part = (i: number) => i < 2 ? `M${ends[i]} ${TOP}H${ends[i + 1]}`
    : `M${spots[1]} ${TOP}C${spots[1] + 30} ${TOP} ${spots[2] - 30} ${LOW} ${spots[2]} ${LOW}`
  // at 是 2 以内时还停在云这里。
  const gone = Math.max(0, at - 2)
  grown.push(glow(`M12 ${LOW}C32 ${LOW} 28 ${TOP} ${start} ${TOP}`, tone === 'off' ? GREY : 'url(#v)', 2.6))
  for (let i = 0; i < 3; i += 1) {
    if (i < gone) grown.push(glow(part(i), color, 2.6))
    else lines.push(ahead(part(i), color))
  }
  const isMoving = stages[at]?.state === 'now' && tone !== 'off'
  if (isMoving) lines.push(sap(gone === 0 ? `M12 ${LOW}C32 ${LOW} 28 ${TOP} ${start} ${TOP}` : part(gone - 1)))

  const isNarrow = size < NARROW
  const say = (x: number, look: string, text: string) => {
    if (!isNarrow || look === 'h' || look === 'b') words.push(word(Math.min(x, size - 26), look, text))
  }
  const push = stages[1]
  const isWaiting = push?.state === 'now'
  const halo = (x: number, y: number, fill: string) => `<circle cx="${x}" cy="${y}" r="15" fill="${fill}" opacity=".15"/>`
  if (at <= 2 && isMoving) marks.push(halo(start, TOP, TRUNK))
  if (isWaiting) holes.push(`<path transform="translate(${start - 15} ${TOP - 12})" d="${CLOUD}"/>`)
  marks.push(cloud(start, isWaiting ? TRUNK : color, !isWaiting))
  say(start, at <= 2 && tone !== 'off' ? 'h' : 'q', isWaiting ? push.note : at === 2 ? stages[2]?.note ?? '' : '已推送')

  const names = ['check', 'review', 'merge'] as const
  names.forEach((name, i) => {
    const one = stages[i + 3]
    if (one === undefined) return
    const x = spots[i] ?? 0
    const y = i === 2 ? LOW : TOP
    const put = (inside: string) => marks.push(`<g transform="translate(${x} ${y})">${inside}</g>`)
    const icon = (stroke: string, d: string = ICON[name]) => `<path d="${d}" stroke="${stroke}" stroke-width="1.7"/>`
    const ring = (stroke: string, extra = '') => {
      holes.push(`<circle cx="${x}" cy="${y}" r="10"/>`)
      return `<circle r="10" stroke="${stroke}" ${extra}/>`
    }
    if (one.state === 'skip') put(`<circle r="3" fill="${color}"/>`)
    else if (one.state === 'todo') put(ring(GREY, 'stroke-opacity=".55" stroke-width="1.5"') + icon(GREY))
    else if (one.state === 'bad') {
      // 卡住的一步旁边垂下一片枯叶。
      marks.push(halo(x, y, RED))
      put(`<g transform="rotate(140) translate(0 -5) scale(1.1)"><path d="${LEAF}" fill="#A98B5B"/></g><circle r="10.5" fill="${RED}"/>${icon('#fff', ICON.bad)}`)
    } else if (one.state === 'now') {
      marks.push(wave(x, y, 9), halo(x, y, TRUNK))
      put(name === 'check' || one.note === '计算中'
        ? `${ring(TRUNK, 'stroke-opacity=".28" stroke-width="2.6"')}<path class="spin" d="M0 -10A10 10 0 0 1 9.4 3.4" stroke="${TRUNK}" stroke-width="2.6"/>${icon(TRUNK)}`
        : `<circle r="10.5" fill="${TRUNK}"/>${icon('#fff')}`)
    } else if (i === 2) {
      put(`<g class="bloom">${[0, 60, 120, 180, 240, 300].map(turn =>
        `<ellipse cy="-7.4" rx="4" ry="5.6" fill="${GOLD}" transform="rotate(${turn})"/>`).join('')}<circle r="4.6" fill="${TRUNK}"/><circle r="1.7" fill="#fff"/></g>`)
    } else put(`<circle r="10" fill="${color}"/>${icon('#fff', ICON.check)}`)
    const look = one.state === 'bad' ? 'b' : one.state === 'now' ? 'h' : i === 2 && one.state === 'done' ? 'g' : 'q'
    say(x, look, one.state === 'bad' ? name === 'check' ? '检查失败' : one.note
      : one.state !== 'now' ? one.name : name === 'check' ? '检查中' : name === 'review' ? '等审查' : one.note)
  })
  return [start, start, start, ...spots]
}

/**
 * 推送进度：从主干长出一根枝条，开 PR 前走到 GitHub，开 PR 后走到合并，画法是同一套。
 * from 是刚才停在第几步（-1 是主干），给出时从那里长到现在的位置；null 表示不播。
 */
export function vineSvg(progress: Progress, tint: number, size: number, from: number | null): { source: string; width: number; height: number } {
  const { at, tone } = progress
  const color = colorOf(tint)
  const into = layers()
  const ends = progress.hasPull ? drawAfter(into, progress, color, size) : drawBefore(into, progress, color, size)
  const { holes, lines, grown, marks, words } = into
  const trunk = glow(`M2 ${LOW}H${size - 2}`, tone === 'done' ? TRUNK : 'url(#t)', 2.6)
  const start = from === null || from < 0 ? 12 : ends[from] ?? 12
  const end = ends[at] ?? size
  const isGrowing = from !== null && from < at && start < end
  const left = Math.round((1 - start / end) * 100)
  const isMoving = tone !== 'off' && (progress.stages[at]?.state === 'now')
  const style = `<style>text{font:12px system-ui,"PingFang SC","Microsoft YaHei",sans-serif;stroke:none}${WORDS_CSS}`
    + (isMoving ? `.sap{animation:s 1.5s linear infinite}@keyframes s{to{stroke-dashoffset:-32}}.leaf{animation:l 2.6s ease-in-out infinite}@keyframes l{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(6deg)}}.spin{animation:sp 1.4s linear infinite}@keyframes sp{to{transform:rotate(360deg)}}${WAVE_CSS}` : '')
    + (isGrowing ? '.grow{animation:gr .7s cubic-bezier(.3,.1,.2,1) backwards}@keyframes gr{0%{clip-path:inset(-20px ' + left + '% -20px -20px)}100%{clip-path:inset(-20px)}}.bloom{animation:bl .6s .55s cubic-bezier(.3,1.6,.5,1) backwards}@keyframes bl{0%{transform:scale(0) rotate(-60deg)}}' : '')
    + '@media(prefers-reduced-motion:reduce){.sap,.leaf,.spin,.grow,.bloom{animation:none}}</style>'
  const fade = progress.hasPull ? 0.6 : 0.35
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${VINE_PX}" viewBox="0 0 ${size} ${VINE_PX}">${style}<defs>`
    + `<linearGradient id="v" gradientUnits="userSpaceOnUse" x1="12" y1="0" x2="58" y2="0"><stop stop-color="${TRUNK}"/><stop offset="1" stop-color="${color}"/></linearGradient>`
    + `<linearGradient id="t" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${size}" y2="0"><stop offset="${fade}" stop-color="${TRUNK}"/><stop offset="1" stop-color="${TRUNK}" stop-opacity=".15"/></linearGradient>`
    + `<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="${size}" height="${VINE_PX}"><rect width="${size}" height="${VINE_PX}" fill="#fff"/><g fill="#000">${holes.join('')}</g></mask></defs>`
    + `<g fill="none" stroke-linecap="round" stroke-linejoin="round"><g mask="url(#m)">${trunk}<g class="grow">${grown.join('')}</g>${lines.join('')}</g>${marks.join('')}</g>${words.join('')}</svg>`
  return { source, width: size, height: VINE_PX }
}

export const vineAlt = ({ stages, at, text }: Progress) => `推送进度：第 ${at + 1} 步，共 ${stages.length} 步，${text}`

type Ink = 'branch' | 'trunk' | 'error' | 'quiet'
/** 终端里的枝条：◆ 是主干，◇ 是还没到的终点；● 已经推送或走过，○ 还没有。 */
export function vineCells(progress: Progress): { text: string; ink: Ink }[] {
  const { stages, at, tone, hasPull, commits } = progress
  const cells: { text: string; ink: Ink }[] = [{ text: '◆', ink: 'trunk' }]
  const own: Ink = tone === 'off' ? 'quiet' : 'branch'
  const here: Ink = tone === 'off' ? 'quiet' : 'trunk'
  const add = (line: string, node: string, isGone: boolean, ink: Ink) =>
    cells.push({ text: line, ink: isGone ? own : 'quiet' }, { text: node, ink })
  if (!hasPull) {
    if (at === 0) {
      add('┄', '◉', false, here)
      return cells
    }
    const isAll = stages[1]?.state === 'done'
    const beads = Math.min(commits, 4)
    const hollow = hollowOf(progress, beads)
    for (let i = 0; i < beads; i += 1) add('━', i >= beads - hollow ? '○' : '●', true, own)
    if (!isAll) add('━', '◉', true, here)
    // 终点是 GitHub；推送完还能开 PR 时，终点换成 PR。
    if (!isAll || stages.length > 2) add('┄', '◇', false, 'quiet')
    else if (beads === 0) add('━', '●', true, own)
    return cells
  }
  const isWaiting = at <= 2 && tone !== 'off'
  add('━', isWaiting ? '◉' : '●', true, isWaiting ? here : own)
  stages.slice(3).forEach((one, i) => {
    const isGone = i + 3 <= at
    const isEnd = i === 2
    const [node, ink]: [string, Ink] = one.state === 'bad' ? ['✕', 'error'] : one.state === 'now' ? ['◉', here]
      : one.state === 'todo' ? [isEnd ? '◇' : '○', 'quiet'] : one.state === 'skip' ? ['·', own] : isEnd ? ['◆', 'trunk'] : ['●', own]
    add(isGone ? '━' : '┄', node, isGone, ink)
  })
  return cells
}

/** 小窗里枝条占多高，单位是像素 */
export const MINI_PX = 40
type Spot = { x: number; y: number }
/** 小窗只能画色块，是同一张图的简化：珠子、云、各步的圆点；flow 是流向现在这一步的光点。 */
export function vineBlots(progress: Progress, tint: number, width: number): { art: Blot[]; flow: Flow } {
  const { stages, at, tone, hasPull, commits } = progress
  const color = tone === 'off' ? GREY : colorOf(tint)
  const top = 13
  const low = MINI_PX - 8
  const root = { x: 6, y: low }
  const lines: string[] = [`<path d="M2 ${low}L${Math.round(width - 4)} ${low}" stroke="${TRUNK}" stroke-width="2"/>`]
  const marks: Blot[] = []
  const along = (p: Spot, q: Spot, t: number): [number, number] => {
    const u = 1 - t
    const middle = (p.x + q.x) / 2
    return [
      +(u ** 3 * p.x + 3 * u * t * middle + t ** 3 * q.x).toFixed(2),
      +(p.y * (u ** 3 + 3 * u * u * t) + q.y * (3 * u * t * t + t ** 3)).toFixed(2),
    ]
  }
  const join = (p: Spot, q: Spot, isGone: boolean, stroke = color) => {
    const middle = (p.x + q.x) / 2
    if (isGone) lines.push(`<path d="M${p.x} ${p.y}C${middle} ${p.y} ${middle} ${q.y} ${q.x} ${q.y}" stroke="${stroke}" stroke-width="2"/>`)
    else for (let i = 1, count = Math.max(3, Math.floor((q.x - p.x) / 7)); i < count; i += 1) {
      const [x, y] = along(p, q, i / count)
      marks.push([x - 0.75, y - 0.75, 1.5, 1.5, stroke])
    }
  }
  const puff = ({ x, y }: Spot, fill: string) => marks.push(
    ...dot({ x: x - 5, y: y + 2 }, 4, fill), ...dot({ x: x + 5, y: y + 2 }, 4, fill), ...dot({ x, y: y - 1 }, 5.5, fill), [x - 5, y + 2, 10, 4, fill])
  const ring = (spot: Spot, size: number, stroke: string) => marks.push(...dot(spot, size, stroke), ...dot(spot, size - 1.5, 'inverseText'))
  const here = (spot: Spot) => marks.push(...dot(spot, 5, TRUNK), ...dot(spot, 2, 'inverseText'))
  const done = (before: Spot, now: Spot) => ({
    art: [...trace(lines.join(''), { x: width, y: MINI_PX }), ...marks],
    flow: { path: Array.from({ length: 16 }, (_, i) => along(before, now, i / 15)), at: [now.x, now.y] as [number, number] },
  })

  if (!hasPull) {
    const from = { x: 36, y: top }
    const isNone = at === 0
    const isAll = !isNone && stages[1]?.state === 'done'
    const tip = { x: isNone ? 40 : Math.round(width * 0.68), y: top }
    const far = { x: Math.round(width - 16), y: top }
    join(root, from, !isNone)
    if (isNone) {
      here(tip)
      return done(root, tip)
    }
    join(from, tip, true)
    const beads = Math.min(commits, 8)
    const hollow = hollowOf(progress, beads)
    const end = tip.x - (isAll ? 18 : 13)
    for (let i = 0; i < beads; i += 1) {
      const spot = { x: Math.round(from.x + (end - from.x) * (beads === 1 ? 0.5 : i / (beads - 1))), y: top }
      if (i >= beads - hollow) ring(spot, 3.5, color)
      else marks.push(...dot(spot, 3, color))
    }
    if (isAll) {
      puff(tip, color)
      if (stages.length === 2) return done(from, tip)
      join({ x: tip.x + 11, y: top }, { x: far.x - 6, y: top }, false)
      ring(far, 5, TRUNK)
      return done(tip, far)
    }
    join({ x: tip.x + 7, y: top }, { x: far.x - 10, y: top }, false, TRUNK)
    puff(far, GREY)
    here(tip)
    return done(from, tip)
  }

  const spots: Spot[] = [
    { x: Math.round(width * 0.18), y: top }, { x: Math.round(width * 0.43), y: top },
    { x: Math.round(width * 0.67), y: top }, { x: Math.round(width - 20), y: low },
  ]
  const spot = (i: number) => i < 0 ? root : spots[i] ?? root
  const gone = Math.max(0, at - 2)
  spots.forEach((one, i) => join(spot(i - 1), one, i <= gone))
  const isWaiting = stages[1]?.state === 'now'
  puff(spot(0), isWaiting || (at === 2 && tone !== 'off') ? TRUNK : color)
  stages.slice(3).forEach((one, i) => {
    const place = spot(i + 1)
    if (one.state === 'todo') ring(place, 4, GREY)
    else if (one.state === 'skip') marks.push(...dot(place, 2, color))
    else if (one.state === 'bad') marks.push(...dot(place, 5, RED))
    else if (one.state === 'now') here(place)
    else marks.push(...dot(place, i === 2 ? 5 : 4, i === 2 ? GOLD : color), ...(i === 2 ? dot(place, 2, TRUNK) : []))
  })
  return done(spot(gone - 1), spot(gone))
}
