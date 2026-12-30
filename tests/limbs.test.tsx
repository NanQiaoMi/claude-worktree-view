import { expect, test } from 'claude-code/testing'
import { arrange, limbCells, limbSvg } from '../hooks/limbs'
import { marksSvg, overviewSvg, parseNodes, rowAt, summarize } from '../hooks/overview'
import type { Tree } from '../types'
import { engine, pane, settle, start } from './engine'

const tree = (path: string, over: Partial<Tree>): Tree => ({
  path, name: path, branch: path, head: path, isMain: false, isCurrent: false,
  isLocked: false, isMissing: false, problem: null,
  counts: { staged: 0, edited: 0, untracked: 0, conflict: 0 }, total: 0, changes: [],
  editedAt: 0, editedFile: '', added: 0, removed: 0, upstream: null, toPush: null,
  toPull: null, ahead: 1, behind: 0, parent: null, subject: '', committedAt: 0, ...over,
})


test('主分支是主干，其他分支错开一级，从分支长出的再错一级', () => {
  const trees = [
    tree('main', { isMain: true, ahead: 0 }),
    tree('old', { behind: 9 }),
    tree('child', { parent: 'new', ahead: 3 }),
    tree('new', { behind: 1, ahead: 2 }),
  ]
  const limbs = arrange(trees, 'origin/main')
  expect(limbs.map(one => [one.tree?.path, one.depth])).toEqual([
    ['main', 0], ['child', 2], ['new', 1], ['old', 1],
  ])
  expect(limbs.map(one => limbCells(one, '●').first.map(cell => cell.text).join('').trimEnd()))
    .toEqual(['●', '│  ╭──●', '├──●', '╰──●'])
  // 主分支没有工作树时仍有主干；没有主分支时以主目录为主干。
  expect(arrange(trees.slice(1), 'origin/main')[0]?.tree).toBe(null)
  expect(arrange(trees, null)[0]?.tree?.path).toBe('main')
})

test('缩略图记下每条分支的起止，标出工作树', () => {
  // m 合并了 b；b 与 a 都来自 r。
  const map = summarize('D:/a', parseNodes('m 4 a b\nb 3 r\na 2 r\nr 1\n'), ['b'])
  expect(map.count).toBe(4)
  expect(map.strands.length).toBe(2)
  const side = map.strands.find(one => one.lane === 1)
  expect(side?.start).toEqual({ row: 0, lane: 0 })
  expect(side?.end).toEqual({ row: 3, lane: 0 })
  expect(map.heads.b?.row).toBe(1)
  const svg = overviewSvg(map, 400, [{ hash: 'b', isLive: false, isCurrent: false }], null)
  expect(/NaN|undefined|Infinity/.test(svg)).toBe(false)
  // 最右是最新的提交，最左是最早的。
  expect([rowAt(1, 100, 400), rowAt(0, 100, 400)]).toEqual([0, 99])
})

test('按住缩略图拖动：提交图跟着移动，没按住时不动', async ($, on) => {
  engine(on, true)
  await $.session.start(start)
  await settle()
  const ui = await $.ui.mount({ ...pane('dock'), surface: 'desktop' })
  await ui.press({ key: 'tab-graph' })
  await settle()
  await ui.press({ key: 'pick-mode' })
  await settle()
  await ui.resize({ in: 'scrub', columns: 56, rows: 6 })
  const go = async (type: 'down' | 'move' | 'up', x: number) => {
    await ui.pointer({ in: 'scrub', type, x, y: 4, button: 'left' })
    await settle()
  }
  const first = async () => (await ui.findAll({ type: 'Text' })).find(one => /^提交 \d+$/.test(one.text ?? ''))?.text
  await go('down', 0)
  expect(await ui.find({ type: 'Text', text: '提交 149' })).toBeDefined()
  await go('move', 28)
  const middle = await first()
  expect(await ui.find({ type: 'Text', text: '提交 149' })).toBeUndefined()
  await go('move', 56)
  expect(await first()).toBe('提交 0')
  expect(middle === '提交 0').toBe(false)
  await go('up', 56)
  await go('move', 0)
  expect(await first()).toBe('提交 0')
  // 滚轮方式：拖动中不重画，松手才换到那一段。
  await ui.press({ key: 'pick-mode' })
  await settle()
  await ui.resize({ in: 'scrub', columns: 56, rows: 4 })
  const range = async () => (await ui.findAll({ type: 'Text' })).map(one => /^第 \d+–\d+ 条/.exec(one.text ?? '')?.[0]).find(Boolean)
  expect(await range()).toBe('第 1–150 条')
  await go('down', 40)
  await go('move', 28)
  expect(await range()).toBe('第 1–150 条')
  await go('up', 28)
  expect(/^第 7\d–150 条$/.test(await range() ?? '')).toBe(true)
  await ui.unmount()
})

test('进场动画只在刚打开时带上；开始修改只换标记层，不动缩略图', () => {
  const limb = arrange([tree('main', { isMain: true }), tree('a', { ahead: 2 })], 'main')[1]
  if (limb === undefined) throw new Error('缺少枝条')
  const look = { isLive: false, isCurrent: false, health: 'good' } as const
  const still = limbSvg(limb, look)
  expect(/class="(tk|br|nd|bu)"/.test(still)).toBe(false)
  const entering = limbSvg(limb, { ...look, order: 1 })
  expect(entering).toContain('class="br"')
  // 每个分组都要闭合，否则整张图画不出来。
  for (const svg of [still, entering, limbSvg(limb, { ...look, order: 1, isLive: true, isNew: true })]) {
    expect(svg.match(/<g[ >]/g)?.length).toBe(svg.match(/<\/g>/g)?.length)
  }
  expect(limbSvg(limb, { ...look, isNew: true })).toContain('class="bu"')

  const map = summarize('D:/a', parseNodes('m 4 a b\nb 3 r\na 2 r\nr 1\n'), ['b'])
  const spot = (isLive: boolean) => [{ hash: 'b', isLive, isCurrent: false }]
  expect(marksSvg(map, 400, spot(true), null, false)).toContain('class="w"')
  expect(marksSvg(map, 400, spot(false), null, false)).not.toContain('class="w"')
  expect(overviewSvg(map, 400, [], null)).not.toContain('class="vr"')
})
