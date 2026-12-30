import type { ClientModule } from 'claude-code'
import { GAP, LINE, ROW } from './space'

export type LiveFile = { word: string; path: string; age: number }
export type LiveProps = {
  label: string
  file: string
  age: number
  /** 这一轮修改累计增删的行数；没有数据时为 0 */
  added: number
  removed: number
  /** 行数前的说明，用来和这个分支的总行数区分 */
  scope: string
  /** 地方窄：只留文件名和时间 */
  isBrief: boolean
  /** 同一轮里还改过的其他文件 */
  files: LiveFile[]
}
type Box = { props: LiveProps; ticks: number; added: number; removed: number }
type State = { step: number; box: Box }

const WINDOW = 4
const TICK_MS = 100
/** 多久没有新改动就算停下，与 register.tsx 的 ACTIVE_MS 一致 */
const FADE_SECONDS = 45

export const agoSeconds = (seconds: number) =>
  seconds < 2 ? '刚刚' : seconds < 60 ? `${seconds} 秒前` : `${Math.floor(seconds / 60)} 分钟前`

/** 高光扫过文件名，行数滚动到新值，秒数自己走；下面列出同一轮改过的文件，横条越短离现在越久。 */
const Live: ClientModule<LiveProps, State> = (props, surface) => {
  const { Box, Text } = surface.elements
  if (surface.state === undefined) {
    const box: Box = { props, ticks: 0, added: props.added, removed: props.removed }
    let step = 0
    surface.setState({ step, box })
    surface.every(TICK_MS, () => {
      step += 1
      box.ticks += 1
      const { added, removed } = box.props
      const ease = (from: number, to: number) => surface.isMotionReduced || Math.abs(to - from) < 1
        ? to : from + (to - from) * 0.35
      box.added = ease(box.added, added)
      box.removed = ease(box.removed, removed)
      if (!surface.isWindowFocused) return
      if (surface.isMotionReduced && box.ticks % 10 !== 0) return
      surface.setState({ step, box })
    })
  } else if (JSON.stringify(surface.state.box.props) !== JSON.stringify(props)) {
    // 收到新的一次修改：秒数从新的时间点重新走。
    surface.state.box.props = props
    surface.state.box.ticks = 0
  }
  const box = surface.state?.box
  const passed = Math.floor(((box?.ticks ?? 0) * TICK_MS) / 1000)
  const added = Math.round(box?.added ?? props.added)
  const removed = Math.round(box?.removed ?? props.removed)

  const chars = [...props.file]
  const at = ((surface.state?.step ?? 0) % (chars.length + WINDOW * 4)) - WINDOW
  const cut = (from: number, to?: number) =>
    chars.slice(Math.max(0, from), to === undefined ? undefined : Math.max(0, to)).join('')
  const parts = surface.isMotionReduced
    ? [props.file, '', '']
    : [cut(0, at), cut(at, at + WINDOW), cut(at + WINDOW)]

  const head = (
    <Box gap={GAP.item} alignItems="center">
      {!props.isBrief && <Box flexShrink={0}><Text size="caption" color="claude">{props.label}</Text></Box>}
      <Box flexShrink={1} minWidth={0}>
        <Text size="caption" mono wrap="truncate-end">
          {parts[0]}<Text color="claude">{parts[1]}</Text>{parts[2]}
        </Text>
      </Box>
      {!props.isBrief && added + removed > 0 && (
        <Box flexShrink={0} gap={GAP.tight}>
          {props.scope !== '' && <Text size="caption" dimColor>{props.scope}</Text>}
          {added > 0 && <Text size="caption" color="success" tabular>+{added}</Text>}
          {removed > 0 && <Text size="caption" color="error" tabular>−{removed}</Text>}
        </Box>
      )}
      <Box flexShrink={0}>
        <Text size="caption" dimColor tabular>{agoSeconds(props.age + passed)}</Text>
      </Box>
    </Box>
  )
  // 只有大面板的分支里才写「本轮」，那里每行一样高；别处跟着所在的那一行。
  if (props.scope === '') return head
  return (
    <Box flexDirection="column">
      <Box height={ROW} flexDirection="column" justifyContent="center">{head}</Box>
      {props.files.map(one => {
        const left = Math.max(0, 1 - (one.age + passed) / FADE_SECONDS)
        return (
          <Box key={one.path} gap={GAP.item} alignItems="center" height={ROW}>
            <Box flexShrink={0}><Text size="caption" dimColor>{one.word}</Text></Box>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text size="caption" mono dimColor wrap="truncate-end">{one.path.slice(one.path.lastIndexOf('/') + 1)}</Text>
            </Box>
            <Box width={4} height={LINE.bar} flexShrink={0} backgroundColor="promptBorder">
              {left > 0 && <Box width={`${Math.max(4, Math.round(left * 100))}%`} height="100%" backgroundColor="claude" />}
            </Box>
            <Box flexShrink={0}>
              <Text size="caption" dimColor tabular>{agoSeconds(one.age + passed)}</Text>
            </Box>
          </Box>
        )
      })}
    </Box>
  )
}

export default Live
