import type { ClientModule } from 'claude-code'
import { GAP, LIMB_ROWS, ROW, TITLE_ROW } from './space'

type Tone = 'success'
export type ShiftProps = {
  /** in 是刚新增的一行，out 是刚移除的一行 */
  kind: 'in' | 'out'
  title: string
  note: string
}

const TICK_MS = 40
/** 新增：名字先淡入，说明晚一点 */
const IN = { from: 7, lag: 2, last: 17 } as const
/** 移除：文字先变淡，整行再收起 */
const OUT = { dim: 3, faint: 8, fold: 17, last: 24 } as const

/** 工作树那一行的文字：新增时淡入，移除时变淡后收起，只播一次。 */
const Shift: ClientModule<ShiftProps, { step: number }> = ({ kind, title, note }, surface) => {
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
  // 收起时先快后慢。
  const folded = kind === 'in' ? 0 : Math.max(0, (step - OUT.fold) / (OUT.last - OUT.fold))
  return (
    <Box flexDirection="column" overflow="hidden" height={+((kind === 'in' ? TITLE_ROW + ROW : LIMB_ROWS) * (1 - folded) ** 2).toFixed(2)}>
      <Box height={TITLE_ROW} flexShrink={0} alignItems="center" gap={GAP.item}>
      {stageOf(0) > 0 && <Box flexShrink={1} minWidth={0}><Text weight="semibold" wrap="truncate-end" {...tint(0)}>{title}</Text></Box>}
      {stageOf(0) > 0 && (
        <Box flexShrink={0}>
          {kind === 'in' ? <Text size="caption" {...tint(0, 'success')}>新建</Text>
            : <Text size="caption" color="error">已移除</Text>}
        </Box>
      )}
      </Box>
      {stageOf(1) > 0 && (
        <Box height={ROW} flexShrink={0} alignItems="center"><Text size="caption" wrap="truncate-end" {...tint(1, undefined, true)}>{note}</Text></Box>
      )}
    </Box>
  )
}

export default Shift
