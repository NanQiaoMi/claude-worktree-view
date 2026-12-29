import type { ClientModule } from 'claude-code'

export type RollProps = {
  /** 窗口里显示几条、每条多高（格） */
  rows: number
  step: number
  /** 第一条是第几个提交，以及一共多少个 */
  offset: number
  total: number
  /** 正在看详情的提交在窗口里的第几行 */
  picked: number | null
}
type Grip = { kind: 'list'; y: number; offset: number; isMoved: boolean } | { kind: 'bar'; y: number; from: number }
type State = { grip: Grip | null; over: number | null }

/** 滚动条占的宽度（格），可点的范围比画出来的宽一些 */
const BAR = 0.7
const BAR_HIT = 2

/** 滑块的位置和长度（格）；历史很长时也保证抓得住。 */
export function thumbOf(props: RollProps): { top: number; size: number } {
  const height = props.rows * props.step
  const size = Math.max(2, height * Math.min(1, props.rows / Math.max(1, props.total)))
  const most = Math.max(1, props.total - props.rows)
  return { top: (height - size) * Math.min(1, props.offset / most), size }
}

/** 盖在提交列表上的透明层：按住拖动、拖滚动条、方向键移动，点一下看详情。 */
const Roll: ClientModule<RollProps, State> = (props, surface) => {
  const { Box } = surface.elements
  const { rows, step, offset, total, picked } = props
  const height = rows * step
  const most = Math.max(0, total - rows)
  const thumb = thumbOf(props)
  const idle: State = { grip: null, over: null }
  if (surface.state === undefined) surface.setState(idle)
  const state = surface.state ?? idle

  const go = (to: number) => {
    const target = Math.max(0, Math.min(most, Math.round(to)))
    if (target !== offset) surface.post({ act: 'move', offset: target })
  }
  const slide = (top: number) => go((top / Math.max(0.1, height - thumb.size)) * most)

  surface.onPointer(event => {
    const now = surface.state ?? idle
    const x = event.fine?.x ?? event.x + 0.5
    const y = event.fine?.y ?? event.y + 0.5
    const row = Math.floor(y / step)
    const isBar = most > 0 && x >= surface.columns - BAR_HIT
    if (event.type === 'leave') return surface.setState({ ...now, over: null })
    if (event.type === 'down') {
      if (!isBar) return surface.setState({ over: row, grip: { kind: 'list', y, offset, isMoved: false } })
      const isOnThumb = y >= thumb.top && y <= thumb.top + thumb.size
      const from = isOnThumb ? thumb.top : y - thumb.size / 2
      surface.setState({ over: null, grip: { kind: 'bar', y, from } })
      if (!isOnThumb) slide(from)
      return
    }
    if (event.type === 'move') {
      if (now.grip === null) {
        const over = isBar || row < 0 || row >= rows ? null : row
        if (over !== now.over) surface.setState({ ...now, over })
      } else if (now.grip.kind === 'bar') slide(now.grip.from + y - now.grip.y)
      else {
        const by = Math.round((now.grip.y - y) / step)
        if (by !== 0 && !now.grip.isMoved) {
          surface.setState({ over: null, grip: { ...now.grip, isMoved: true } })
        }
        if (by !== 0 || now.grip.isMoved) go(now.grip.offset + by)
      }
      return
    }
    if (event.type === 'up') {
      // 没拖动就是点击。
      if (now.grip?.kind === 'list' && !now.grip.isMoved && row >= 0 && row < rows) {
        surface.post({ act: 'pick', row: offset + row })
      }
      surface.setState({ ...now, grip: null })
    }
  })
  surface.onKey(event => {
    const steps: Record<string, number> = {
      up: -1, down: 1, pageup: 1 - rows, pagedown: rows - 1, home: -total, end: total,
    }
    const by = steps[event.key]
    if (by !== undefined) go(offset + by)
  })

  const edge = (row: number, color: 'claude' | 'promptBorder') => (
    <Box position="absolute" left={0} top={row * step + 0.15} width={0.3} height={step - 0.5}
      backgroundColor={color} />
  )
  return (
    <Box width="100%" height={height} position="relative">
      {state.over !== null && state.over !== picked && edge(state.over, 'promptBorder')}
      {picked !== null && edge(picked, 'claude')}
      {most > 0 && (
        <Box position="absolute" top={0} right={0} width={BAR} height={height}>
          <Box position="absolute" top={thumb.top} right={0} width={BAR} height={thumb.size}
            backgroundColor={state.grip?.kind === 'bar' ? 'claude' : 'inactive'} />
        </Box>
      )}
    </Box>
  )
}

export default Roll
