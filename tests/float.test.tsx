import { expect, test } from 'claude-code/testing'
import { fitRows } from '../hooks/mini'
import { BAND, engine, openCount, settle, start } from './engine'

const beside = (surface: 'desktop' | 'terminal', over = {}) => ({
  plugin: 'worktree-view', component: 'BesidePrompt', surface,
  props: { maxColumns: 8, floatRows: 40, floatColumns: 90, isWorking: false, view: {}, ...over },
})

test('悬浮小窗：不占侧栏，能切页、滚动、跳转、展开和收起', async ($, on) => {
  engine(on, true)
  on('ui.render', { component: 'BesidePrompt' }, ($$: any, e: any) => {
    const { Text } = $$.ui.resolve(e)
    return <Text>empty</Text>
  })
  const before = openCount()
  await $.session.start(start)
  await settle()
  expect(openCount()).toBe(before)

  const ui = await $.ui.mount(beside('desktop', { floatRows: 13 }) as any) as any
  await ui.resize({ in: 'float', columns: 42, rows: 11 })
  const has = async (text: string | RegExp) =>
    await ui.find({ type: 'Text', text, in: 'float' }) !== undefined
  const at = async (type: string, x: number, y: number) => {
    await ui.pointer({ in: 'float', type, x, y, button: 'left' })
    await settle()
  }
  const click = async (x: number, y: number) => {
    await at('down', x, y)
    await at('up', x, y)
  }
  // 色块要够描出曲线，又不能超过一棵树的上限。
  const blots = async () => (await ui.findAll({ type: 'Box', in: 'float' })).length
  expect(await has('fix/歌词')).toBe(true)
  expect(await blots() > 30).toBe(true)

  await click(9, 0)
  expect([await has('提交 0'), await has('提交 5'), await has('提交 6')]).toEqual([true, true, false])
  expect(await blots() < 600).toBe(true)

  // 切页后下划线滑到「提交图」下面，停稳后不再移动。
  const lines = async () => (await ui.findAll({ type: 'Box', in: 'float' }))
    .filter((one: any) => one.props.top === 1.24).map((one: any) => one.props.left)
  await ui.advance(80)
  const [early] = await lines()
  await ui.advance(1500)
  expect(await lines()).toEqual([8])
  expect(early > 0 && early < 8).toBe(true)

  // 向上拖三格正好两条（每条一格半）。
  await at('down', 5, 9)
  await at('move', 5, 6)
  await at('up', 5, 6)
  expect([await has('提交 1'), await has('提交 7')]).toEqual([false, true])
  await ui.key({ key: 'down', in: 'float' })
  await settle()
  expect(await has('提交 8')).toBe(true)

  // 右侧滚动条：拖到底是最早的提交（按需加载），拖回顶是最新的。
  await at('down', 41, 10)
  expect(await has('提交 149')).toBe(true)
  await at('move', 41, 1)
  await at('up', 41, 1)
  expect(await has('提交 0')).toBe(true)

  await click(33, 0)
  expect(openCount()).toBe(before + 1)

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as any)
  await at('down', 40, 0)
  expect(await ui.find({ type: 'Text', text: 'empty' })).toBeDefined()
  await band.press({ key: 'band-float' })
  await settle()
  expect(await ui.find({ type: 'Client', key: 'float' })).toBeDefined()
  await band.unmount()
  await ui.unmount()

  // 只有 8 行时仍放得下三条提交。
  const small = await $.ui.mount(beside('desktop', { floatRows: 8, floatColumns: 40 }) as any) as any
  await small.resize({ in: 'float', columns: 34, rows: 6 })
  const shows = async (text: string) => await small.find({ type: 'Text', text, in: 'float' }) !== undefined
  expect([await shows('提交 0'), await shows('提交 2'), await shows('提交 3')]).toEqual([true, true, false])
  await small.unmount()

  // 地方太小或在终端里时不画。
  for (const one of [beside('desktop', { floatRows: 5 }), beside('terminal')]) {
    const none = await $.ui.mount(one as any)
    expect(await none.find({ type: 'Text', text: 'empty' })).toBeDefined()
    await none.unmount()
  }
})

test('工作树少时行距放宽但有上限，剩下的地方留给最近活动', async () => {
  expect(fitRows('trees', 13, 9)).toEqual({ visible: 5, rowPx: 36 })
  expect(fitRows('trees', 13, 4)).toEqual({ visible: 4, rowPx: 44 })
  expect(fitRows('trees', 13, 2)).toEqual({ visible: 2, rowPx: 44 })
})
