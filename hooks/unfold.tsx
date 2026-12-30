import type { ClientModule, ElementTable } from 'claude-code'
import { GAP, ROW } from './space'

type Tone = 'success' | 'warning' | 'error' | 'inactive' | 'claude'
/** 详情里的一行：说明（可带合计行数），或一个改动的文件 */
export type DetailRow =
  | { kind: 'note'; text: string; added: number; removed: number }
  | { kind: 'file'; word: string; tone: Tone; name: string; folder: string; side: string; isHot: boolean }
/** 0 还没出现，1 很淡，2 稍淡，3 完整 */
type Stage = 0 | 1 | 2 | 3

const TICK_MS = 35
/** 每一行比上一行晚几拍开始 */
const LAG = 1
const LAST = 3
/** 播放完毕：每一行都完整显示 */
const DONE = 1_000_000

/** 各界面共用的画法；只有桌面端会用到前三个阶段。 */
export function drawRow(
  { Box, Text }: Pick<ElementTable<'desktop'>, 'Box' | 'Text'>, row: DetailRow, stage: Stage = 3,
) {
  if (stage === 0) return <Text size="caption"> </Text>
  // 先用边框那种很淡的颜色，再到次要文字，最后才是本来的颜色，看起来像淡入。
  const tint = (color?: Tone) => stage === 1 ? { color: 'promptBorder' as const }
    : stage === 2 || color === undefined ? { dimColor: true } : { color }
  if (row.kind === 'note') {
    return (
      <Box alignItems="center" justifyContent="space-between" gap={GAP.item}>
        <Box flexShrink={1} minWidth={0}><Text size="caption" {...tint()} wrap="truncate-end">{row.text}</Text></Box>
        {row.added + row.removed > 0 && (
          <Box flexShrink={0} gap={GAP.tight}>
            <Text size="caption" {...tint()}>共</Text>
            {row.added > 0 && <Text size="caption" {...tint('success')} tabular>+{row.added}</Text>}
            {row.removed > 0 && <Text size="caption" {...tint('error')} tabular>−{row.removed}</Text>}
          </Box>
        )}
      </Box>
    )
  }
  return (
    <Box gap={GAP.item} alignItems="center">
      <Box width={2} flexShrink={0}>
        <Text size="caption" mono {...tint(row.tone)}>{row.word}</Text>
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text size="caption" mono wrap="truncate-end" {...(stage === 3 ? {} : tint())}>
          {row.name}{row.folder !== '' && <Text {...tint()}>{'  '}{row.folder}</Text>}
        </Text>
      </Box>
      <Box flexShrink={0}>
        <Text size="caption" tabular {...tint(row.isHot ? 'claude' : undefined)}>{row.side}</Text>
      </Box>
    </Box>
  )
}

/** 展开详情时各行自上而下依次淡入；之后内容更新不再重播。 */
const Unfold: ClientModule<{ rows: DetailRow[] }, { step: number }> = ({ rows }, surface) => {
  const { Box } = surface.elements
  if (surface.state === undefined) {
    // 窗口不在前台时没人看，直接显示完整。
    let step = surface.isMotionReduced || !surface.isWindowFocused ? DONE : 0
    // 只为刚展开时的这些行播放，后来多出来的直接显示。
    const end = rows.length * LAG + LAST
    surface.setState({ step })
    if (step < DONE) {
      const stop = surface.every(TICK_MS, () => {
        step = surface.isMotionReduced || !surface.isWindowFocused || step + 1 >= end ? DONE : step + 1
        surface.setState({ step })
        if (step === DONE) stop()
      })
    }
  }
  const step = surface.state?.step ?? 0
  return (
    <Box flexDirection="column">
      {rows.map((row, at) => (
        <Box key={String(at)} height={ROW} flexDirection="column" justifyContent="center">
          {drawRow(surface.elements as never, row, Math.max(0, Math.min(LAST, step - at * LAG)) as Stage)}
        </Box>
      ))}
    </Box>
  )
}

export default Unfold
