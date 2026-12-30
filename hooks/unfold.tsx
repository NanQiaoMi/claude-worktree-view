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

/** 新出现的文件：先淡入，底色再亮一小会儿 */
const GLOW = 24
/** 不再有改动的文件：先变淡，再收起 */
const LEAVE = { faint: 5, fold: 10, last: 15 } as const

type Line = { key: string; row: DetailRow; kind: 'keep' | 'in' | 'out'; from: number }
type Box = { step: number; lines: Line[]; isCut: boolean; seen: string }

const linesOf = (rows: readonly DetailRow[]): Line[] => rows.map((row, at) => ({
  key: row.kind === 'file' ? `${row.folder}/${row.name}` : `note:${at}`, row, kind: 'keep', from: 0,
}))

/** 换上新内容：多出来的文件标成淡入，少掉的留在原处淡出。文件太多没列全时分不清，直接换。 */
export function mergeLines(had: readonly Line[], rows: readonly DetailRow[], step: number, isPlain: boolean): Line[] {
  const next = linesOf(rows)
  if (isPlain) return next
  const old = new Map(had.filter(one => one.kind !== 'out').map(one => [one.key, one]))
  const merged = next.map((one): Line => {
    const was = old.get(one.key)
    if (was !== undefined) return { ...one, kind: was.kind, from: was.from }
    return one.row.kind === 'file' ? { ...one, kind: 'in', from: step } : one
  })
  had.forEach((one, at) => {
    if (one.row.kind !== 'file' || next.some(now => now.key === one.key)) return
    const before = merged.findIndex(now => now.key === had[at - 1]?.key)
    merged.splice(before + 1, 0, one.kind === 'out' ? one : { ...one, kind: 'out', from: step })
  })
  return merged
}

/** 展开详情时各行自上而下依次淡入；之后只有新增和不再改动的文件各播一次。 */
const Unfold: ClientModule<{ rows: DetailRow[]; isCut: boolean }, { box: Box }> = ({ rows, isCut }, surface) => {
  const { Box } = surface.elements
  const seen = JSON.stringify(rows)
  if (surface.state === undefined) {
    // 窗口不在前台时没人看，直接显示完整。
    const isStill = surface.isMotionReduced || !surface.isWindowFocused
    const box: Box = { step: isStill ? DONE : 0, lines: linesOf(rows), isCut, seen }
    // 只为刚展开时的这些行播放，后来多出来的另算。
    const end = rows.length * LAG + LAST
    surface.setState({ box })
    surface.every(TICK_MS, () => {
      const isMoving = box.lines.some(one => one.kind !== 'keep')
      if (box.step >= DONE && !isMoving) return
      box.step = box.step < DONE && (surface.isMotionReduced || !surface.isWindowFocused || box.step + 1 >= end)
        ? DONE : box.step + 1
      box.lines = box.lines.flatMap((one): Line[] => {
        const age = surface.isMotionReduced ? DONE : box.step - one.from
        if (one.kind === 'out') return age >= LEAVE.last ? [] : [one]
        return one.kind === 'in' && age >= GLOW ? [{ ...one, kind: 'keep' }] : [one]
      })
      surface.setState({ box })
    })
  } else if (surface.state.box.seen !== seen) {
    const { box } = surface.state
    // 逐行淡入还没播完就来了新内容：直接换上，不叠两种动画。
    const isPlain = surface.isMotionReduced || box.isCut || isCut || box.step < DONE
    Object.assign(box, { lines: mergeLines(box.lines, rows, box.step, isPlain), isCut, seen })
  }
  const box = surface.state?.box
  const step = box?.step ?? 0
  return (
    <Box flexDirection="column">
      {(box?.lines ?? linesOf(rows)).map((one, at) => {
        const age = step - one.from
        const isOut = one.kind === 'out'
        const stage = isOut ? (age >= LEAVE.faint ? 1 : 2)
          : Math.max(0, Math.min(LAST, one.kind === 'in' ? Math.floor(age / 2) : step - at * LAG))
        const height = isOut ? ROW * Math.min(1, (LEAVE.last - age) / (LEAVE.last - LEAVE.fold)) : ROW
        return (
          <Box key={isOut ? `out:${one.key}` : one.key} height={+height.toFixed(2)} flexDirection="column" justifyContent="center"
            overflow="hidden" backgroundColor={one.kind === 'in' ? 'diffAddedDimmed' : undefined}>
            {drawRow(surface.elements as never, one.row, stage as Stage)}
          </Box>
        )
      })}
    </Box>
  )
}

export default Unfold
