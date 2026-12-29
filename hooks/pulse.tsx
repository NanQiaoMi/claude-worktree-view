import type { ClientModule } from 'claude-code'

// Claude Code 等待时的花形，来回播放像在呼吸。
const FRAMES = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢']
const STILL = '✻'

const Pulse: ClientModule<{ size: 'body' | 'caption' }, number> = (props, surface) => {
  const { Box, Text } = surface.elements
  if (surface.state === undefined) {
    let frame = 0
    surface.setState(frame)
    surface.every(120, () => {
      if (!surface.isWindowFocused || surface.isMotionReduced) return
      frame = (frame + 1) % FRAMES.length
      surface.setState(frame)
    })
  }
  const glyph = surface.isMotionReduced ? STILL : (FRAMES[surface.state ?? 0] ?? STILL)
  return (
    <Box width={2} justifyContent="center">
      <Text color="claude" size={props.size}>{glyph}</Text>
    </Box>
  )
}

export default Pulse
