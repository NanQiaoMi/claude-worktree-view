import type { ClientModule } from 'claude-code'
import { GAP, ROW, TITLE_ROW } from './space'

type Tone = 'success' | 'warning' | 'error'
export type ShiftProps = {
  /** in 是刚新增的一行，out 是刚移除的一行 */
  kind: 'in' | 'out'
  title: string
  note: string
  chips: { text: string; color?: Tone }[]
}

const TICK_MS = 40
/** 新增：等枝条快长到头，文字再从上到下淡入 */
const IN = { from: 7, lag: 2, last: 17 } as const
/** 移除：文字先变淡，等枝条缩回去，整行再收起 */
const OUT = { dim: 3, faint: 8, fold: 17, last: 24 } as const
/** 移除的一行和下一行之间的距离（格），桌面端约 16 像素 */
const PAD = 0.8
export const SHIFT_ROWS = TITLE_ROW + ROW * 2

/** 工作树那一行的文字：新增时淡入，移除时变淡后收起，只播一次。 */
const Shift: ClientModule<ShiftProps, { step: number }> = ({ kind, title, note, chips }, surface) => {
  const { Box, Text } = surface.elements
  const last = kind === 'in' ? IN.last : OUT.last
  if (surface.state === undefined) {
    let step = surface.isMotionReduced ? last : 0
    surface.setState({ step })
    if (step < last) {
      const stop = surface.every(TICK_MS, () => {
        step = surface.isMotionReduced ? last : step + 1
        surface.setState({ step })
        if (step >= last) stop()
      })
    }
  }
  const step = surface.isMotionReduced ? last : surface.state?.step ?? 0
  if (kind === 'out' && step >= last) return <Box height={0} />

  // 0 还没出现，1 很淡，2 稍淡，3 本来的颜色
  const stageOf = (line: number) => kind === 'out'
    ? step >= OUT.faint ? 1 : step >= OUT.dim ? 2 : 3
    : Math.max(0, Math.min(3, Math.floor((step - IN.from - line * IN.lag) / 2) + 1))
  const tint = (line: number, color?: Tone, isQuiet = false) => {
    const stage = stageOf(line)
    return stage === 1 ? { color: 'promptBorder' as const }
      : stage === 2 || isQuiet ? { dimColor: true } : { color }
  }
  const row = (line: number, height: number, inside: unknown) => (
    <Box height={height} flexShrink={0} alignItems="center" gap={GAP.item}>
      {stageOf(line) > 0 && inside as never}
    </Box>
  )
  // 收起时先快后慢。
  const folded = kind === 'in' ? 0 : Math.max(0, (step - OUT.fold) / (OUT.last - OUT.fold))
  const full = SHIFT_ROWS + (kind === 'in' ? 0 : PAD)
  return (
    <Box flexDirection="column" overflow="hidden" height={+(full * (1 - folded) ** 2).toFixed(2)}>
      {row(0, TITLE_ROW, [
        <Box flexShrink={1} minWidth={0}>
          <Text weight="semibold" wrap="truncate-end" {...tint(0)}>{title}</Text>
        </Box>,
        <Box flexShrink={0}>
          {kind === 'in' ? <Text size="caption" {...tint(0, 'success')}>新建</Text>
            : <Text size="caption" color="error">已移除</Text>}
        </Box>,
      ])}
      {row(1, ROW, <Text size="caption" wrap="truncate-end" {...tint(1, undefined, true)}>{note}</Text>)}
      {row(2, ROW, (
        <Text size="caption" tabular wrap="truncate-end">
          {chips.map((one, at) => (
            <Text {...tint(2, one.color, one.color === undefined)}>{at > 0 ? '  ' : ''}{one.text}</Text>
          ))}
        </Text>
      ))}
    </Box>
  )
}

export default Shift
