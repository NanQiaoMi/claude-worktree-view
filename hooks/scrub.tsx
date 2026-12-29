import type { ClientModule } from 'claude-code'

type State = { x: number | null; isHeld: boolean }

/** 盖在缩略图上的透明层：按住拖动时持续报位置；没按住时在指针处画一条细线。 */
const Scrub: ClientModule<{ width: number; isLazy: boolean }, State> = ({ width, isLazy }, surface) => {
  const { Box } = surface.elements
  if (surface.state === undefined) surface.setState({ x: null, isHeld: false })
  surface.onPointer(event => {
    const x = event.fine?.x ?? event.x + 0.5
    const isHeld = event.type === 'down'
      || (event.type === 'move' && (surface.state?.isHeld ?? false))
    surface.setState({ x: event.type === 'leave' ? null : x, isHeld })
    // 整段滚动的图每换一次位置要重画，所以只在松手时换；拖动中用细线示意。
    const isDue = isLazy ? event.type === 'up' : isHeld
    if (isDue && surface.columns > 0) {
      surface.post({ share: Math.max(0, Math.min(1, x / surface.columns)), width })
    }
  })
  const { x, isHeld } = surface.state ?? { x: null, isHeld: false }
  return (
    <Box width="100%" height="100%" position="relative">
      {x !== null && (isLazy || !isHeld) && (
        <Box position="absolute" top={0} bottom={0} left={x} width={isHeld ? 0.4 : 0.12} backgroundColor="claude" />
      )}
    </Box>
  )
}

export default Scrub
