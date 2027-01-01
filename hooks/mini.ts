import { lanesOf, tintOf } from './graph'
import type { GraphRow } from './graph'
import { strokes } from './reel'

/**
 * 小窗只能画文字和纯色方块，放不了矢量图。
 * 所以沿用大面板算出的曲线，把每条线描成半像素的细色块：[左, 上, 宽, 高, 颜色]，单位是像素。
 */
export type Blot = [number, number, number, number, string]

/** 小窗里一格约 7.4 像素宽、16 像素高（按实际截图量得）。 */
export const CELL = { x: 7.4, y: 16 } as const
/** 页签行占几格，含下面的分隔线 */
export const HEAD_ROWS = 1.6
/** 每条提交至少多高 */
const LEAST = 22

/** 把剩余高度平分给每一条，底部不留空；取偶数，节点中心才能落在整像素上。 */
export function fitRows(rows: number): { visible: number; rowPx: number } {
  const room = (rows - HEAD_ROWS) * CELL.y
  const visible = Math.max(1, Math.floor(room / LEAST))
  return { visible, rowPx: Math.floor(room / visible / 2) * 2 }
}
type Point = { x: number; y: number }

/** 把落在线上的小格合并成尽量少的方块：横着并和竖着并各试一次。 */
function merge(cells: ReadonlySet<string>, grid: number, color: string): Blot[] {
  const points = [...cells].map(one => one.split(' ').map(Number) as [number, number])
  const pack = (isAcross: boolean) => {
    const lines = new Map<number, number[]>()
    for (const [x, y] of points) {
      const [line, at] = isAcross ? [y, x] : [x, y]
      const list = lines.get(line)
      if (list === undefined) lines.set(line, [at])
      else list.push(at)
    }
    const done: number[][] = []
    let open = new Map<string, number[]>()
    let before = Number.NaN
    for (const line of [...lines.keys()].sort((a, b) => a - b)) {
      const list = (lines.get(line) ?? []).sort((a, b) => a - b)
      const next = new Map<string, number[]>()
      let from = list[0] ?? 0
      list.forEach((at, i) => {
        const after = list[i + 1]
        if (after === at + 1) return
        const key = `${from} ${at}`
        const old = line === before + 1 ? open.get(key) : undefined
        if (old !== undefined) {
          old[3] = line
          next.set(key, old)
        } else {
          const made = [from, line, at, line]
          done.push(made)
          next.set(key, made)
        }
        from = after ?? 0
      })
      open = next
      before = line
    }
    return done
  }
  const across = pack(true)
  const down = pack(false)
  const isAcross = across.length <= down.length
  return (isAcross ? across : down).map(([a = 0, from = 0, b = 0, to = 0]): Blot => {
    const long = (b - a + 1) * grid
    // 相邻两块重叠一点，缩放后才不会露出接缝。
    const wide = (to - from + 1) * grid + 0.25
    return isAcross ? [a * grid, from * grid, long, wide, color] : [from * grid, a * grid, wide, long, color]
  })
}

function stamp(cells: Set<string>, at: Point, radius: number, grid: number, limit: { x: number; y: number }) {
  const from = (value: number) => Math.floor((value - radius) / grid)
  const to = (value: number) => Math.ceil((value + radius) / grid)
  for (let y = from(at.y); y <= to(at.y); y += 1) {
    for (let x = from(at.x); x <= to(at.x); x += 1) {
      const cx = (x + 0.5) * grid
      const cy = (y + 0.5) * grid
      if (cx < 0 || cy < 0 || cx > limit.x || cy > limit.y) continue
      if ((cx - at.x) ** 2 + (cy - at.y) ** 2 <= radius * radius) cells.add(`${x} ${y}`)
    }
  }
}

/** 描出一段由本插件生成的路径（只含 M、L、V、C 的绝对坐标）；淡淡的光晕略过。 */
export function trace(art: string, limit: { x: number; y: number }, grid = 0.5): Blot[] {
  const blots: Blot[] = []
  for (const [, d = '', color = '', opacity = '1'] of
    art.matchAll(/<path d="([^"]+)" stroke="([^"]+)" stroke-width="[\d.]+"(?: opacity="([\d.]+)")?/g)) {
    if (Number(opacity) < 0.2) continue
    // 一律两像素宽、以整像素为中心，竖线、曲线和节点才对得齐。
    const radius = 1
    const cells = new Set<string>()
    let at: Point = { x: 0, y: 0 }
    const along = (length: number, spot: (t: number) => Point) => {
      const steps = Math.max(1, Math.ceil(length / 0.4))
      for (let i = 0; i <= steps; i += 1) stamp(cells, spot(i / steps), radius, grid, limit)
    }
    for (const [, kind = '', rest = ''] of d.matchAll(/([MLVC])([^MLVC]*)/g)) {
      const n = (rest.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
      const start = at
      if (kind === 'M') at = { x: n[0] ?? 0, y: n[1] ?? 0 }
      else if (kind === 'V') {
        const top = Math.max(0, Math.min(start.y, n[0] ?? 0))
        const bottom = Math.min(limit.y, Math.max(start.y, n[0] ?? 0))
        at = { x: start.x, y: n[0] ?? 0 }
        if (bottom > top) blots.push([start.x - radius, top, radius * 2, bottom - top, color])
      } else if (kind === 'L') {
        const end = { x: n[0] ?? 0, y: n[1] ?? 0 }
        along(Math.hypot(end.x - start.x, end.y - start.y), t => ({
          x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t,
        }))
        at = end
      } else {
        const [ax = 0, ay = 0, bx = 0, by = 0, x = 0, y = 0] = n
        along(Math.hypot(ax - start.x, ay - start.y) + Math.hypot(bx - ax, by - ay) + Math.hypot(x - bx, y - by), t => {
          const u = 1 - t
          return {
            x: u ** 3 * start.x + 3 * u * u * t * ax + 3 * u * t * t * bx + t ** 3 * x,
            y: u ** 3 * start.y + 3 * u * u * t * ay + 3 * u * t * t * by + t ** 3 * y,
          }
        })
        at = { x, y }
      }
    }
    blots.push(...merge(cells, grid, color))
  }
  return blots
}

/** 圆或菱形：几个同心方块叠在一起，边缘整齐，也没有接缝。 */
export function dot(at: Point, radius: number, color: string, isDiamond = false): Blot[] {
  const blots: Blot[] = []
  for (let half = 0.5; half < radius + 0.01; half += 0.5) {
    const middle = half - 0.25
    const wide = Math.round((isDiamond ? radius - middle : Math.sqrt(radius * radius - middle * middle)) * 2) / 2
    if (wide <= 0) continue
    // 同样宽的只留最高的一块。
    const last = blots.at(-1)
    if (last !== undefined && last[2] === wide * 2) blots.pop()
    blots.push([at.x - wide, at.y - half, wide * 2, half * 2, color])
  }
  return blots
}

/** 节点；有工作树停着的画成圆环。 */
function node(
  at: Point, color: string, look: 'plain' | 'ring' | 'diamond',
): Blot[] {
  if (look === 'diamond') return dot(at, 5, color, true)
  return look === 'plain' ? dot(at, 3.5, color)
    : [...dot(at, 5, color), ...dot(at, 2.5, 'inverseText')]
}

const round = (list: readonly Blot[]) => list.map(([x, y, w, h, color]): Blot =>
  [+x.toFixed(2), +y.toFixed(2), +w.toFixed(2), +h.toFixed(2), color])

export type MiniMark = 'none' | 'tree'

/** 提交图的枝条；返回文字起点。 */
export function miniGraph(
  lines: readonly GraphRow[], marks: readonly MiniMark[], width: number, rowPx: number,
): { blots: Blot[]; left: number; spots: [number, number][] } {
  const lanes = lanesOf(lines.slice(0, marks.length))
  // 只分两档宽度：滚动时分支数一变，文字也不会左右跳。
  const room = lanes <= 3 ? 42 : 66
  const step = Math.min(14, Math.floor(room / lanes / 2) * 2)
  const limit = { x: width, y: marks.length * rowPx }
  const nodeY = rowPx / 2
  const art = strokes(lines, marks.length, lanes, step, { row: rowPx, node: nodeY, turn: rowPx - 1 })
  const spots: [number, number][] = []
  const nodes = marks.flatMap((mark, at) => {
    const line = lines[at]
    if (line === undefined) return []
    const spot = { x: Math.min(line.lane, lanes - 1) * step + step / 2 + 1, y: at * rowPx + nodeY }
    spots[at] = [spot.x, spot.y]
    return node(spot, tintOf(line.tint), mark === 'tree' ? 'ring' : line.forks.length > 0 ? 'diamond' : 'plain')
  })
  return { blots: round([...trace(art, limit), ...nodes]), left: room + 6, spots }
}

/** 光点从父枝流向节点的路线，单位是像素 */
export type Flow = { path: [number, number][]; at: [number, number] }
