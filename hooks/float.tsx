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
  /** 正在修改：第二行改为显示文件和本轮行数 */
  live: { file: string; added: number; removed: number } | null
}
export type FloatEvent = { word: string; color: string; branch: string; text: string; side: string }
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
  /** 页签行以下一共多少格高 */
  area: number
  /** 当前分支下面：现在这一步的说明，和收成一行的其他分支；top 是离页签行多远 */
  step: { text: string; color: string | null; top: number } | null
  others: { text: string; top: number } | null
  /** 剩下的地方放最近活动 */
  recent: FloatEvent[]
  /** 有几个工作树正在被修改 */
  busy: number
  offset: number
  count: number
  total: number
  visible: number
}
type Counts = { added: number; removed: number }
/** 动画走到哪里；只在计时器里推进，数据更新时改目标 */
type Motion = {
  props: FloatProps
  /** 拿到这份数据后过了多少毫秒，秒数据此自己走 */
  passed: number
  beats: number
  step: number
  /** 页签下划线的位置（格） */
  tab: number
  /** 切页后枝条长出来的进度，0 到 1 */
  grow: number
  /** 滚动后列表还差多少格到位 */
  shift: number
  /** 滚动条滑块的位置（格） */
  bar: number
  counts: Map<string, Counts>
}
type State = { grip: { y: number; offset: number } | 'bar' | null; over: string | null; motion: Motion }

const TABS = [
  { act: 'trees', label: '当前分支', from: 0, to: 8 },
  { act: 'graph', label: '提交图', from: 10, to: 16 },
] as const
const TOOLS = [
  { act: 'expand', label: '面板', from: 10, to: 6 },
  { act: 'hide', label: '收起', from: 4, to: 0 },
] as const
const TICK_MS = 40
/** 光点和呼吸每隔几拍动一次，过渡动画每拍都动 */
const SLOW = 4
const PULSE = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'] as const
const SHEEN = 4

const tabOf = (page: FloatProps['page']) => page === 'graph' ? TABS[1].from : TABS[0].from
const sizesOf = ({ total, visible, rowHeight, offset }: FloatProps) => {
  const track = visible * rowHeight
  const thumb = Math.max(0.8, track * Math.min(1, visible / Math.max(1, total)))
  return { track, thumb, bar: total <= visible ? 0 : (offset / (total - visible)) * (track - thumb) }
}

/** 朝目标推进一拍；全部到位时返回 false，之后就不再重画。 */
function advance(motion: Motion, isInstant: boolean): boolean {
  const { props } = motion
  let isMoving = false
  const ease = (from: number, to: number, rate: number, near: number) => {
    if (from === to) return to
    isMoving = true
    return isInstant || Math.abs(to - from) < near ? to : from + (to - from) * rate
  }
  motion.tab = ease(motion.tab, tabOf(props.page), 0.35, 0.08)
  motion.shift = ease(motion.shift, 0, 0.4, 0.05)
  motion.bar = ease(motion.bar, sizesOf(props).bar, 0.4, 0.05)
  if (motion.grow < 1) {
    isMoving = true
    motion.grow = isInstant ? 1 : Math.min(1, motion.grow + 0.09)
  }
  for (const { key, live } of props.rows) {
    if (live === null) motion.counts.delete(key)
    else {
      const was = motion.counts.get(key) ?? { added: 0, removed: 0 }
      motion.counts.set(key, {
        added: ease(was.added, live.added, 0.2, 1), removed: ease(was.removed, live.removed, 0.2, 1),
      })
    }
  }
  return isMoving
}

/** 换了一份数据：定出各段动画从哪里开始。 */
function follow(motion: Motion, props: FloatProps) {
  const was = motion.props
  if (was === props) return
  motion.props = props
  const mark = (one: FloatProps) => one.rows.map(row => `${row.key} ${row.age} ${row.live?.file ?? ''}`).join('\n')
  if (mark(was) !== mark(props)) motion.passed = 0
  if (was.page !== props.page) {
    motion.grow = 0
    motion.shift = 0
    motion.bar = sizesOf(props).bar
  } else if (was.offset !== props.offset) {
    motion.shift = Math.sign(props.offset - was.offset) * props.rowHeight * 0.7
  }
}

/** 悬浮小窗：点页签切换，上下拖动或按方向键滚动，拖右侧滚动条跳到任意位置。 */
const Float: ClientModule<FloatProps, State> = (props, surface) => {
  const { Box, Text } = surface.elements
  const { offset, count, visible, cell, rowHeight, head, pad } = props
  const canScroll = props.total > visible
  // 没有滚动条时文字顶到右边，与「收起」对齐。
  const edge = canScroll ? 1.4 : 0
  if (surface.state === undefined) {
    const motion: Motion = {
      props, passed: 0, beats: 0, step: 0, tab: tabOf(props.page), grow: 0, shift: 0, bar: sizesOf(props).bar, counts: new Map(),
    }
    surface.setState({ grip: null, over: null, motion })
    surface.every(TICK_MS, () => {
      const now = surface.state
      if (now === undefined) return
      const isLive = motion.props.busy > 0
      const isStill = surface.isMotionReduced
      motion.beats += 1
      motion.passed += TICK_MS
      const isMoving = advance(motion, isStill || !surface.isWindowFocused)
      // 有人在改时光点才流动；减少动态时只走秒数；失去焦点就停。
      const isBeat = isLive && surface.isWindowFocused && motion.beats % (isStill ? 25 : SLOW) === 0
      if (isBeat && !isStill) motion.step += 1
      if (isMoving || isBeat) surface.setState({ ...now })
    })
  } else follow(surface.state.motion, props)
  const state: State = surface.state ?? {
    grip: null, over: null, motion: {
      props, passed: 0, beats: 0, step: 0, tab: tabOf(props.page), grow: 0, shift: 0, bar: sizesOf(props).bar, counts: new Map(),
    },
  }
  const { motion } = state
  const scroll = (to: number) => {
    const target = Math.max(0, Math.min(count - visible, to))
    if (target !== offset) surface.post({ act: 'scroll', offset: target })
  }
  const passed = Math.floor(motion.passed / 1000)
  const sideOf = (row: FloatRow) => {
    const age = row.age + passed
    return !row.isLive ? row.side : age < 2 ? '刚刚' : `${age}秒`
  }
  /** 三颗光点依次流向节点，节点中心随之一张一合。 */
  const glow = props.flows.flatMap(({ path, at: [x, y] }): Blot[] => {
    const isStill = surface.isMotionReduced
    const beat = isStill ? 2.5 : 2.2 + Math.sin(motion.step / 2.2) * 0.9
    const spots = isStill || path.length === 0 ? [] : [0, 1, 2].flatMap(i => {
      const spot = path[(motion.step + i * 7) % 21]
      return spot === undefined ? [] : dot({ x: spot[0], y: spot[1] }, 2, 'claude')
    })
    return [...spots, ...dot({ x, y }, 5, 'claude'), ...dot({ x, y }, Math.round(beat * 2) / 2, 'inverseText')]
  })
  const { track, thumb } = sizesOf(props)
  /** 滚动条可以拖到还没读到的历史，由插件按需加载 */
  const jump = (y: number) => {
    const share = Math.max(0, Math.min(1, (y - head - thumb / 2) / (track - thumb)))
    surface.post({ act: 'jump', offset: Math.round(share * (props.total - visible)) })
  }
  const isOthers = (y: number) => props.others !== null
    && y >= head + props.others.top && y < head + props.others.top + 1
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
      else if (isOthers(y)) surface.post({ act: 'others' })
      else if (y >= head && x >= surface.columns - 1.2 && canScroll) {
        surface.setState({ ...now, grip: 'bar' })
        jump(y)
      } else if (y >= head) surface.setState({ ...now, grip: { y, offset } })
    }
    if (event.type === 'move') {
      if (now.grip === 'bar') jump(y)
      else if (now.grip !== null) scroll(now.grip.offset + Math.round((now.grip.y - y) / rowHeight))
      else {
        const isBar = canScroll && y >= head && y < head + track && x >= surface.columns - 1.2
        const over = isBar ? 'bar' : isOthers(y) ? 'others' : toolAt(x, y)?.act ?? null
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
  // 先快后慢地长出来；文字一行接一行地靠过来。
  const grown = 1 - (1 - motion.grow) ** 2
  const enter = (at: number) => (1 - Math.min(1, Math.max(0, motion.grow * 2 - at / Math.max(1, visible)))) ** 2 * 1.6
  const liveNote = (row: FloatRow) => {
    if (row.live === null) return null
    const shown = motion.counts.get(row.key) ?? row.live
    const added = Math.round(shown.added)
    const removed = Math.round(shown.removed)
    const chars = [...row.live.file]
    const at = surface.isMotionReduced ? -SHEEN : (motion.step % (chars.length + SHEEN * 5)) - SHEEN
    const part = (from: number, to: number) => chars.slice(Math.max(0, from), Math.max(0, to)).join('')
    return (
      <Box gap={1} width="100%">
        {added > 0 && <Box flexShrink={0}><Text color="success">+{added}</Text></Box>}
        {removed > 0 && <Box flexShrink={0}><Text color="error">−{removed}</Text></Box>}
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">
            {part(0, at)}<Text color="claude">{part(at, at + SHEEN)}</Text>{part(at + SHEEN, chars.length)}
          </Text>
        </Box>
      </Box>
    )
  }
  const below = props.rows.length * rowHeight

  return (
    <Box position="relative" width="100%" height="100%" overflow="hidden">
      <Box position="absolute" top={1.3} left={0} right={0} height={0.06} backgroundColor="promptBorder" />
      {TABS.map(one => (
        <Box position="absolute" top={0} left={one.from} height={1.36} flexDirection="column">
          {tab(one, one.act === props.page)}
        </Box>
      ))}
      <Box position="absolute" top={1.24} left={+motion.tab.toFixed(2)} height={0.12} overflow="hidden" flexDirection="column">
        {/* 用同样的字撑出宽度，下划线才和页签一样长。 */}
        <Box width="100%" height={0.12} flexShrink={0} backgroundColor="claude" />
        <Text bold>{TABS.find(one => one.act === props.page)?.label}</Text>
      </Box>
      {props.busy > 0 && surface.columns >= 40 && (
        <Box position="absolute" top={0} right={12} height={1} gap={1}>
          <Box width={1.4} justifyContent="center">
            <Text color="claude">{surface.isMotionReduced ? '✻' : PULSE[motion.step % PULSE.length]}</Text>
          </Box>
          <Text color="claude">{props.busy} 个在改</Text>
        </Box>
      )}
      {TOOLS.map(one => <Box position="absolute" top={0} right={one.to} height={1}>{tab(one, false)}</Box>)}
      <Box position="absolute" top={head} left={0} right={0} height={props.area} overflow="hidden">
        <Box position="absolute" top={+motion.shift.toFixed(2)} left={0} right={0} height={props.area}>
        <Box position="absolute" top={0} left={0} right={0} height={+(track * grown).toFixed(2)} overflow="hidden">
          {paint(props.art)}
          {motion.grow >= 1 && paint(glow)}
        </Box>
        {props.hint !== '' && <Text dimColor wrap="truncate-end">{props.hint}</Text>}
        {props.rows.map((row, at) => (
          <Box key={row.key} position="absolute" left={+(row.left + enter(at)).toFixed(2)} right={edge} height={1} gap={1}
            top={at * rowHeight + pad}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text wrap="truncate-end" bold={row.isStrong}>{row.title}</Text>
            </Box>
            <Box flexShrink={0}>
              <Text dimColor={!row.isLive} color={row.isLive ? 'claude' : undefined}>{sideOf(row)}</Text>
            </Box>
          </Box>
        ))}
        {props.rows.map((row, at) => (row.note !== '' || row.live !== null) && (
          <Box key={`${row.key}-note`} position="absolute" left={+(row.left + enter(at)).toFixed(2)} right={edge} height={1}
            top={at * rowHeight + pad + 1}>
            {liveNote(row) ?? <Text wrap="truncate-end" dimColor={row.noteColor === null} color={row.noteColor ?? undefined}>{row.note}</Text>}
          </Box>
        ))}
        {props.step !== null && (
          <Box position="absolute" top={props.step.top} left={0} right={0} height={1}>
            <Text wrap="truncate-end" color={props.step.color ?? undefined} dimColor={props.step.color === null}>{props.step.text}</Text>
          </Box>
        )}
        {props.others !== null && (
          <Box position="absolute" top={props.others.top} left={0} right={0} height={1} gap={1}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text wrap="truncate-end" color={state.over === 'others' ? 'claude' : undefined} dimColor={state.over !== 'others'}>{props.others.text}</Text>
            </Box>
            <Box flexShrink={0}>
              <Text color={state.over === 'others' ? 'claude' : undefined} dimColor={state.over !== 'others'}>›</Text>
            </Box>
          </Box>
        )}
        </Box>
        {props.recent.length > 0 && (
          <Box position="absolute" top={below + 0.2} left={0} right={0} height={0.06} backgroundColor="promptBorder" />
        )}
        {props.recent.map((one, at) => (
          <Box key={`recent-${at}`} position="absolute" top={below + 0.55 + at * 1.15} left={0} right={0} height={1} gap={1}>
            <Box flexShrink={0}><Text color={one.color}>{one.word}</Text></Box>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text dimColor wrap="truncate-end">{one.branch} · {one.text}</Text>
            </Box>
            <Box flexShrink={0}><Text dimColor>{one.side}</Text></Box>
          </Box>
        ))}
        {canScroll && (
          <Box position="absolute" top={+(state.grip === 'bar' ? sizesOf(props).bar : motion.bar).toFixed(2)} right={0} width={0.5} height={thumb}
            backgroundColor={state.grip === 'bar' ? 'claude' : state.over === 'bar' ? 'inactive' : 'promptBorder'} />
        )}
      </Box>
    </Box>
  )
}

export default Float
