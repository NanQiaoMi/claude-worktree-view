import type { ClientModule } from 'claude-code'

import { dot } from './mini'
import type { Blot, Flow } from './mini'

export type FloatRow = {
  key: string
  /** 文字起点，单位是格 */
  left: number
  title: string
  side: string
  /** 空字符串表示只有一行 */
  note: string
  noteColor: string | null
  isLive: boolean
  /** 正在修改时，最近一次改动距今几秒 */
  age: number
  isStrong: boolean
}
export type FloatProps = {
  page: 'trees' | 'graph'
  /** 一格合多少像素；色块按像素给，画时折算成格 */
  cell: { x: number; y: number }
  art: Blot[]
  flows: Flow[]
  rows: FloatRow[]
  /** 页签行、第一行字上方的空隙，单位都是格 */
  head: number
  pad: number
  /** 每条占几格高 */
  rowHeight: number
  hint: string
  offset: number
  count: number
  total: number
  visible: number
}
type State = { grip: { y: number; offset: number } | 'bar' | null; over: string | null; step: number }

const TABS = [
  { act: 'trees', label: '工作树', from: 0, to: 6 },
  { act: 'graph', label: '提交图', from: 8, to: 14 },
] as const
const TOOLS = [
  { act: 'expand', label: '展开', from: 10, to: 6 },
  { act: 'hide', label: '收起', from: 4, to: 0 },
] as const
let hasLive = false
/** 拿到这份数据后过了几拍，秒数据此自己走 */
let lastRows = ''
let ticks = 0
const TICK_MS = 140

/** 悬浮小窗：点页签切换，上下拖动或按方向键滚动，拖右侧滚动条跳到任意位置。 */
const Float: ClientModule<FloatProps, State> = (props, surface) => {
  const { Box, Text } = surface.elements
  const { offset, count, visible, cell, rowHeight, head, pad } = props
  const canScroll = props.total > visible
  // 没有滚动条时文字顶到右边，与「收起」对齐。
  const edge = canScroll ? 1.4 : 0
  hasLive = props.flows.length > 0
  const rowsNow = props.rows.map(one => `${one.key} ${one.age} ${one.note}`).join('\n')
  if (lastRows !== rowsNow) {
    lastRows = rowsNow
    ticks = 0
  }
  if (surface.state === undefined) {
    surface.setState({ grip: null, over: null, step: 0 })
    // 只有真的有人在改时才动，平时不重画；减少动态时只走秒数。
    surface.every(TICK_MS, () => {
      const now = surface.state
      if (now === undefined || !hasLive) return
      ticks += 1
      if (!surface.isWindowFocused || (surface.isMotionReduced && ticks % 7 !== 0)) return
      surface.setState({ ...now, step: now.step + 1 })
    })
  }
  const state = surface.state ?? { grip: null, over: null, step: 0 }
  const scroll = (to: number) => {
    const target = Math.max(0, Math.min(count - visible, to))
    if (target !== offset) surface.post({ act: 'scroll', offset: target })
  }
  const passed = Math.floor((ticks * TICK_MS) / 1000)
  const sideOf = (row: FloatRow) => {
    const age = row.age + passed
    return !row.isLive ? row.side : age < 2 ? '刚刚' : `${age}秒`
  }
  /** 三颗光点依次流向节点，节点中心随之一张一合。 */
  const glow = props.flows.flatMap(({ path, at: [x, y] }): Blot[] => {
    const isStill = surface.isMotionReduced
    const beat = isStill ? 2.5 : 2.2 + Math.sin(state.step / 2.2) * 0.9
    const spots = isStill || path.length === 0 ? [] : [0, 1, 2].flatMap(i => {
      const spot = path[(state.step + i * 7) % 21]
      return spot === undefined ? [] : dot({ x: spot[0], y: spot[1] }, 2, 'claude')
    })
    return [...spots, ...dot({ x, y }, 5, 'claude'), ...dot({ x, y }, Math.round(beat * 2) / 2, 'inverseText')]
  })
  const track = visible * rowHeight
  const thumb = Math.max(0.8, track * Math.min(1, visible / Math.max(1, props.total)))
  /** 滚动条可以拖到还没读到的历史，由插件按需加载 */
  const jump = (y: number) => {
    const share = Math.max(0, Math.min(1, (y - head - thumb / 2) / (track - thumb)))
    surface.post({ act: 'jump', offset: Math.round(share * (props.total - visible)) })
  }
  const toolAt = (x: number, y: number) => y >= head ? undefined
    : TABS.find(one => x >= one.from && x < one.to)
      ?? TOOLS.find(one => x >= surface.columns - one.from && x < surface.columns - one.to)

  surface.onPointer(event => {
    const now = surface.state ?? state
    const x = event.fine?.x ?? event.x + 0.5
    const y = event.fine?.y ?? event.y + 0.5
    if (event.type === 'leave' && now.over !== null) surface.setState({ ...now, over: null })
    if (event.type === 'up') surface.setState({ ...now, grip: null })
    if (event.type === 'down') {
      const tool = toolAt(x, y)
      if (tool !== undefined) surface.post({ act: tool.act })
      else if (y >= head && x >= surface.columns - 1.2 && canScroll) {
        surface.setState({ ...now, grip: 'bar' })
        jump(y)
      } else if (y >= head) surface.setState({ ...now, grip: { y, offset } })
    }
    if (event.type === 'move') {
      if (now.grip === 'bar') jump(y)
      else if (now.grip !== null) scroll(now.grip.offset + Math.round((now.grip.y - y) / rowHeight))
      else {
        const over = toolAt(x, y)?.act ?? null
        if (over !== now.over) surface.setState({ ...now, over })
      }
    }
  })
  surface.onKey(event => {
    const steps: Record<string, number> = {
      up: -1, down: 1, pageup: -visible, pagedown: visible, home: -count, end: count,
    }
    const step = steps[event.key]
    if (step !== undefined) scroll(offset + step)
  })

  const cells = (value: number, size: number) => +(value / size).toFixed(3)
  const paint = (list: readonly Blot[]) => list.map(([x, y, wide, tall, color]) => (
    <Box position="absolute" left={cells(x, cell.x)} top={cells(y, cell.y)}
      width={cells(wide, cell.x)} height={cells(tall, cell.y)} backgroundColor={color} />
  ))
  const tab = (one: typeof TABS[number] | typeof TOOLS[number], isOn: boolean) => (
    <Text color={isOn || state.over === one.act ? 'claude' : undefined} bold={isOn}
      dimColor={!isOn && state.over !== one.act}>{one.label}</Text>
  )
  const from = props.total <= visible ? 0 : (offset / (props.total - visible)) * (track - thumb)

  return (
    <Box position="relative" width="100%" height="100%" overflow="hidden">
      <Box position="absolute" top={1.3} left={0} right={0} height={0.06} backgroundColor="promptBorder" />
      {TABS.map(one => (
        <Box position="absolute" top={0} left={one.from} height={1.36} flexDirection="column">
          <Box height={1.24}>{tab(one, one.act === props.page)}</Box>
          {one.act === props.page && <Box width="100%" height={0.12} backgroundColor="claude" />}
        </Box>
      ))}
      {TOOLS.map(one => <Box position="absolute" top={0} right={one.to} height={1}>{tab(one, false)}</Box>)}
      <Box position="absolute" top={head} left={0} right={0} height={track} overflow="hidden">
        {paint(props.art)}
        {paint(glow)}
        {props.hint !== '' && <Text dimColor wrap="truncate-end">{props.hint}</Text>}
        {props.rows.map((row, at) => (
          <Box key={row.key} position="absolute" left={row.left} right={edge} height={1} gap={1}
            top={at * rowHeight + pad}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text wrap="truncate-end" bold={row.isStrong}>{row.title}</Text>
            </Box>
            <Box flexShrink={0}>
              <Text dimColor={!row.isLive} color={row.isLive ? 'claude' : undefined}>{sideOf(row)}</Text>
            </Box>
          </Box>
        ))}
        {props.rows.map((row, at) => row.note !== '' && (
          <Box key={`${row.key}-note`} position="absolute" left={row.left} right={edge} height={1}
            top={at * rowHeight + pad + 1}>
            <Text wrap="truncate-end" dimColor={row.noteColor === null} color={row.noteColor ?? undefined}>{row.note}</Text>
          </Box>
        ))}
        {canScroll && (
          <Box position="absolute" top={from} right={0} width={0.5} height={thumb}
            backgroundColor={state.grip === 'bar' ? 'claude' : 'promptBorder'} />
        )}
      </Box>
    </Box>
  )
}

export default Float
