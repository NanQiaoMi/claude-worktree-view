import type { ClientModule } from 'claude-code'

type Props = { behind: number; ahead: number; isTerminal: boolean }
type State = { behind: number; ahead: number; box: { props: Props } }

const HALF = 5

/** 领先与落后的长度变化时平滑过渡；数值是 0 到 100 的百分比。 */
const Meter: ClientModule<Props, State> = (props, surface) => {
  const { Box } = surface.elements
  if (surface.state === undefined) {
    const box = { props }
    let behind = 0
    let ahead = 0
    surface.setState({ behind, ahead, box })
    surface.every(40, () => {
      const to = box.props
      if (behind === to.behind && ahead === to.ahead) return
      const ease = (from: number, target: number) =>
        surface.isMotionReduced || Math.abs(target - from) < 1
          ? target : from + (target - from) * 0.2
      behind = ease(behind, to.behind)
      ahead = ease(ahead, to.ahead)
      surface.setState({ behind, ahead, box })
    })
  } else {
    surface.state.box.props = props
  }

  const bar = (size: number, isLeft: boolean) => (
    <Box
      width={HALF} height={props.isTerminal ? 1 : 0.3} backgroundColor="promptBorder"
      justifyContent={isLeft ? 'flex-end' : 'flex-start'}
    >
      {size >= 1 && (
        <Box width={`${Math.round(size)}%`} height="100%"
          backgroundColor={isLeft ? 'inactive' : 'success'} />
      )}
    </Box>
  )
  return (
    <Box height={1} alignItems="center" gap={props.isTerminal ? 1 : 0.2}>
      {bar(surface.state?.behind ?? 0, true)}
      {bar(surface.state?.ahead ?? 0, false)}
    </Box>
  )
}

export default Meter
