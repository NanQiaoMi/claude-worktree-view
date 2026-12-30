import { expect, test } from 'claude-code/testing'

import { fitLabels } from '../hooks/register'
import { layout, parseRefs, rowCells } from '../hooks/graph'
import type { Commit } from '../types'
import { engine, moveRefs, pane, settle, start, passedCount } from './engine'

const commit = (hash: string, ...parents: string[]): Commit =>
  ({ hash, parents, at: 0, author: '', refs: [], subject: hash })
const draw = (...commits: Commit[]) =>
  layout(commits).map(row => rowCells(row, 3, '●').map(one => one.text).join('').trimEnd())

test('分支线的画法：分叉、合并、多个父提交', () => {
  expect(draw(commit('m', 'a', 'b'), commit('a', 'r'), commit('b', 'r'), commit('r')))
    .toEqual(['●─╮', '● │', '│ ●', '●─╯'])
  expect(draw(commit('x', 'r'), commit('y', 'r'), commit('r'))).toEqual(['●', '│ ●', '●─╯'])
  expect(draw(commit('o', 'a', 'b', 'c'), commit('a'), commit('b'), commit('c')))
    .toEqual(['●─╮─╮', '● │ │', '  ● │', '    ●'])
})

test('同一提交上的本地与远程同名分支只留一个标签', () => {
  expect(parseRefs('HEAD -> refs/heads/main, refs/remotes/origin/main, refs/remotes/origin/HEAD, tag: refs/tags/v1, refs/remotes/origin/x/y'))
    .toEqual([
      { kind: 'branch', name: 'main' }, { kind: 'tag', name: 'v1' },
      { kind: 'remote', name: 'origin/x/y' },
    ])
})

test('标签放不下时截短或收起，不挤掉提交说明', () => {
  const fit = (room: number, ...texts: string[]) =>
    fitLabels(texts.map(text => ({ text })), room).map(one => one.text)
  expect(fit(30, 'main', 'v1')).toEqual(['main', 'v1'])
  expect(fit(20, 'f4-sun-compare（游离）', 'chore/windows')).toEqual(['f4-sun-compare（…'])
  expect(fit(20, 'feat/a', 'chore/windows-dev')).toEqual(['feat/a'])
})

test('提交图按需加载：不打开不读，每次一页，点开才读文件', async ($, on) => {
  const seen = engine(on, true)
  const count = (start: string) => seen.filter(argv => argv.slice(4).join(' ').startsWith(start)).length
  const HISTORY = 'log --topo-order -z'
  await $.session.start(start)
  await settle()
  const ui = await $.ui.mount({ ...pane('dock'), surface: 'desktop' })
  expect(count(HISTORY)).toBe(0)
  expect(count('for-each-ref')).toBe(0)

  await ui.press({ key: 'tab-graph' })
  await settle()
  expect(count(HISTORY)).toBe(1)
  // 桌面端默认把整段画成一张可由浏览器滚动的图；刷新时一个字都不能变，否则滚动位置会丢。
  const reel = async () => {
    const found = (await ui.findAll({ type: 'Svg' })).find(one => one.props.isInteractive === true)
    return found === undefined ? null : String(found.props.source)
  }
  const drawing = await reel()
  expect(drawing?.includes('提交 149')).toBe(true)
  // 每条提交的改动文件都画在图里，框内就能看。
  expect(drawing?.includes('src/c149.ts')).toBe(true)
  expect(drawing?.includes('new-bbbbbbb2.ts')).toBe(true)
  // 行数和文件清单一次读完；两个文件合计增 13 删 3，画成条形图。
  expect(count('log --no-walk')).toBe(1)
  expect(/>新增<tspan class="A" x="\d+">13<\/tspan>/.test(drawing ?? '')).toBe(true)
  expect(drawing).toContain('class="u D"')
  // 两个文件各有一小段比例条；切换时的动效随系统设置停下。
  expect(/<path class="A" d="M\d+ 58h\d+M\d+ 78h\d+"\/>/.test(drawing ?? '')).toBe(true)
  expect(drawing).toContain('transition-duration:0s')
  expect(/<script|foreignObject|\son\w+=|NaN|undefined|Infinity/.test(drawing ?? '')).toBe(false)
  expect((drawing?.length ?? 0) < 131072).toBe(true)
  await ui.press({ key: 'refresh' })
  await settle()
  expect((await reel()) === drawing).toBe(true)

  await ui.press({ key: 'pick-mode' })
  await settle()
  expect(await reel()).toBe(null)
  // 固定窗口：永远只画 7 条。
  const drawn = async () => (await ui.findAll({ type: 'Text' })).filter(one => /^提交 \d+$/.test(one.text ?? '')).length
  const at = async (range: string) => {
    expect(await ui.find({ type: 'Text', text: new RegExp(`第 ${range} 条，共 150 条`) })).toBeDefined()
    expect(await drawn()).toBe(7)
  }
  await at('1–7')

  // 引用没变，刷新时不重读历史；变了才读。
  await ui.press({ key: 'refresh' })
  await settle()
  expect(count(HISTORY)).toBe(1)
  moveRefs()
  await ui.press({ key: 'refresh' })
  await settle()
  expect(count(HISTORY)).toBe(2)

  await ui.press({ key: 'more' })
  await settle()
  await at('7–13')
  await ui.press({ key: 'newest' })
  await settle()
  await at('1–7')

  // 每条 2.4 格。按住上拖三条，窗口往后走三条；松手后再动不算。
  await ui.resize({ in: 'roll', columns: 56, rows: 17 })
  const go = async (type: 'down' | 'move' | 'up', x: number, y: number) => {
    await ui.pointer({ in: 'roll', type, x, y, button: 'left' })
    await settle()
  }
  await go('down', 10, 12)
  await go('move', 10, 5)
  await at('4–10')
  await go('move', 10, 12)
  await at('1–7')
  await go('move', 10, 5)
  await go('up', 10, 5)
  await go('move', 10, 0)
  await at('4–10')
  expect(count('show')).toBe(0)

  // 滑块拖到底是最早的提交，拖过头也停住。
  await go('down', 55, 0)
  await go('move', 55, 40)
  await go('up', 55, 40)
  await at('144–150')
  await ui.key({ in: 'roll', key: 'home' })
  await settle()
  await at('1–7')
  await ui.key({ in: 'roll', key: 'down' })
  await settle()
  await at('2–8')
  await ui.key({ in: 'roll', key: 'up' })
  await settle()

  // 应用把滚轮交过来时也推动窗口，面板自己不动。
  const before = passedCount()
  await ($.ui as any).scroll({
    component: 'Pane', requestId: 'worktree-panel', bodyRows: 40, contentRows: 40, by: 3, offset: 0,
    origin: { kind: 'person' },
  })
  await settle()
  expect(passedCount()).toBe(before)
  await at('3–9')
  await ui.key({ in: 'roll', key: 'home' })
  await settle()

  // 点第三条：详情在窗口下方，窗口仍是 7 条；移走后详情还在。
  await go('down', 10, 6)
  await go('up', 10, 6)
  expect(count('show')).toBe(1)
  expect(await ui.find({ type: 'Text', text: /^歌词\.ts\s+src$/ })).toBeDefined()
  expect(await ui.find({ key: 'copy:bbbbbbb2' })).toBeDefined()
  await ui.press({ key: 'more' })
  await settle()
  expect(await ui.find({ key: 'copy:bbbbbbb2' })).toBeDefined()
  await ui.press({ key: 'newest' })
  await settle()
  await ui.unmount()

  for (const surface of ['terminal', 'vscode', 'mobile'] as const) {
    const other = await $.ui.mount({ ...pane('dock'), surface })
    expect(await other.find({ type: 'Text', text: /◆ fix\/歌词/ })).toBeDefined()
    expect(await other.find({ type: 'Text', text: /#v1/ })).toBeDefined()
    expect(await other.find({ type: 'Text', text: /提交 6/ })).toBeDefined()
    await other.unmount()
  }
})
