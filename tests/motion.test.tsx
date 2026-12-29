import { expect, test } from 'claude-code/testing'

import { BAND, engine, hold, pane, settle, start } from './engine'

test('动画逐帧前进，秒数自己走，失去焦点和减少动态时停下', async ($, on) => {
  engine(on, true)
  const release = hold()
  await $.session.start(start)
  await settle()
  const call = $.tool.call({ tool: 'Edit', file_path: 'D:/仓库 一/app-fix/已 暂存.ts', old_string: 'a', new_string: 'b' } as any)
  await settle()

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface } as any) as any
    const glyph = async () => (await ui.find({ type: 'Text', in: 'band-pulse' } as any))?.text
    const seen = new Set<string | undefined>()
    for (let i = 0; i < 10; i += 1) {
      seen.add(await glyph())
      await ui.advance(120)
    }
    expect(seen.size).toBe(6)
    expect(await ui.find({ type: 'Text', text: /[2-9] 秒前|刚刚/, in: 'band-live' } as any)).toBeDefined()
    await ui.advance(5000)
    expect(await ui.find({ type: 'Text', text: /^[5-7] 秒前$/, in: 'band-live' } as any)).toBeDefined()

    await ui.setWindowFocused(false)
    const still = await glyph()
    await ui.advance(360)
    expect(await glyph()).toBe(still)
    await ui.unmount()
  }

  // 桌面端的进度条是一张自带动画的图，长度直接写在图里。
  const drawn = await $.ui.mount({ ...pane('dock'), surface: 'desktop' }) as any
  const bars = (await drawn.findAll({ type: 'Svg' })).map((one: any) => String(one.props.source)).filter((one: string) => one.includes('class="g"'))
  expect(bars.length > 0).toBe(true)
  expect(bars.some((one: string) => /class="l"[^>]* width="41\.5"/.test(one))).toBe(true)
  await drawn.unmount()

  const ui = await $.ui.mount({ ...pane('dock'), surface: 'terminal' }) as any
  const filled = async () => (await ui.findAll({ type: 'Box', in: 'meter:D:/仓库 一/app' } as any))
    .map((one: any) => one.props.width).filter((width: unknown) => typeof width === 'string')
  await ui.advance(80)
  const early = await filled()
  await ui.advance(3000)
  const late = await filled()
  expect(late).toEqual(['100%', '8%'])
  expect(early).not.toEqual(late)
  await ui.unmount()
  release()
  await call
})
