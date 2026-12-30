import type { ClientModule } from 'claude-code'

type State = { box: { isOn: boolean; size: number } }

const TICK_MS = 30

/** 页签下划线：旧的朝新页签那边收短，新的从那边长出来，看起来像滑过去。 */
const Underline: ClientModule<{ isOn: boolean; side: 'left' | 'right' }, State> = ({ isOn, side }, surface) => {
  const { Box } = surface.elements
  if (surface.state === undefined) {
    const box = { isOn, size: isOn ? 100 : 0 }
    surface.setState({ box })
    surface.every(TICK_MS, () => {
      const goal = box.isOn ? 100 : 0
      if (box.size === goal) return
      const isDone = surface.isMotionReduced || !surface.isWindowFocused || Math.abs(goal - box.size) < 3
      box.size = isDone ? goal : box.size + (goal - box.size) * 0.3
      surface.setState({ box })
    })
  } else surface.state.box.isOn = isOn
  const size = Math.round(surface.state?.box.size ?? (isOn ? 100 : 0))
  return (
    <Box width="100%" height={1} justifyContent={side === 'left' ? 'flex-start' : 'flex-end'}>
      {size > 0 && <Box width={`${size}%`} height={1} backgroundColor="claude" />}
    </Box>
  )
}

export default Underline
