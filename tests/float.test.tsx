import { expect, test } from 'claude-code/testing'
import { fitRows } from '../hooks/mini'
import { BAND, engine, openCount, pane, panes, seat, settle, start, trunk } from './engine'

const beside = (surface: 'desktop' | 'terminal', over = {}) => ({
  plugin: 'worktree-view', component: 'BesidePrompt', surface,
  props: { maxColumns: 8, floatRows: 40, floatColumns: 90, isWorking: false, view: {}, ...over },
})

test('悬浮小窗：不占侧栏，能切页、滚动、跳转、展开和收起', async ($, on) => {
  panes.isOpen = false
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
  // 色块数要有上限。
  const blots = async () => (await ui.findAll({ type: 'Box', in: 'float' })).length
  // 只突出当前分支，其他的收成一行。
  expect([await has('main'), await has('fix/歌词'), await has(/其他 2 个分支/)]).toEqual([true, false, true])

  await click(11, 0)
  expect([await has('提交 0'), await has('提交 5'), await has('提交 6')]).toEqual([true, true, false])
  expect(await blots() < 600).toBe(true)

  // 切页后下划线滑到「提交图」下面，停稳后不再移动。
  const lines = async () => (await ui.findAll({ type: 'Box', in: 'float' }))
    .filter((one: any) => one.props.top === 1.24).map((one: any) => one.props.left)
  await ui.advance(80)
  const [early] = await lines()
  await ui.advance(1500)
  expect(await lines()).toEqual([10])
  expect(early > 0 && early < 10).toBe(true)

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

  // 按下时面板就打开，小窗随之让开。
  await at('down', 33, 0)
  expect(openCount()).toBe(before + 1)

  // 面板开着时小窗让开；面板在别的标签页后面、或关掉后，小窗自己回来。
  const isDrawn = async () => await ui.find({ type: 'Client', key: 'float' }) !== undefined
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as any)
  expect([await isDrawn(), await band.find({ key: 'band-float' })]).toEqual([false, undefined])
  const full = await $.ui.mount({ ...pane('dock'), surface: 'desktop' })
  panes.isShown = false
  await full.press({ key: 'refresh' })
  await settle()
  expect(await isDrawn()).toBe(true)
  panes.isShown = true
  await full.press({ key: 'refresh' })
  await settle()
  expect(await isDrawn()).toBe(false)
  await full.press({ key: 'close-pane' })
  await settle()
  expect(await isDrawn()).toBe(true)
  await full.unmount()
  await ui.resize({ in: 'float', columns: 42, rows: 11 })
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

test('小窗里提交图的行距占满高度', () => {
  expect(fitRows(13)).toEqual({ visible: 8, rowPx: 22 })
})

test('手动收起过的小窗，关掉面板后不会自己回来', async ($, on) => {
  panes.isOpen = false
  engine(on, true)
  on('ui.render', { component: 'BesidePrompt' }, ($$: any, e: any) => {
    const { Text } = $$.ui.resolve(e)
    return <Text>empty</Text>
  })
  await $.session.start(start)
  await settle()
  const ui = await $.ui.mount(beside('desktop') as any)
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as any)
  for (const key of ['band-float', 'open-pane', 'open-pane']) {
    await band.press({ key })
    await settle()
  }
  expect(panes.isOpen).toBe(false)
  expect(await ui.find({ type: 'Client', key: 'float' })).toBeUndefined()
  await band.unmount()
  await ui.unmount()
})

test('主分支：小窗、面板和输入框上方都写明和远程差多少', async ($, on) => {
  panes.isOpen = false
  seat.at = 'D:/仓库 一/app'
  for (const [ab, text, color] of [
    ['+2 -3', '2 个提交待推送 · 3 个提交待拉取', 'warning'], ['+0 -0', '已与 origin/main 同步', 'success'],
  ] as const) {
    trunk.ab = ab
    if (ab === '+2 -3') {
      engine(on, true)
      await $.session.start(start)
    }
    await settle()
    const full = await $.ui.mount({ ...pane('dock'), surface: 'mobile' })
    await full.press({ key: 'refresh' })
    await settle()
    expect(await full.find({ type: 'Text', text: `主分支 · ${text}` })).toBeDefined()
    await full.unmount()
    const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as any)
    expect(await band.find({ type: 'Text', text: new RegExp(`main.*${text}`) })).toBeDefined()
    expect((await band.find({ type: 'Text', text: '●' }) as any).props.color).toBe(color)
    await band.unmount()
    const ui = await $.ui.mount(beside('desktop') as any) as any
    await ui.resize({ in: 'float', columns: 42, rows: 13 })
    expect(await ui.find({ type: 'Text', text, in: 'float' })).toBeDefined()
    await ui.unmount()
  }
  trunk.ab = ''
})
