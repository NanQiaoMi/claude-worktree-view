import { expect, test } from 'claude-code/testing'
import { othersText, splitTrees, tintsOf } from '../hooks/focus'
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


test('突出当前分支，其他的按值不值得看排序', () => {
  const trees = [
    tree('main', { isMain: true, ahead: 0, committedAt: 9 }),
    tree('old', { committedAt: 1 }),
    tree('dirty', { total: 2, committedAt: 2 }),
    tree('here', { isCurrent: true, committedAt: 3 }),
    tree('live', { total: 1, committedAt: 0 }),
  ]
  const isLive = (one: Tree) => one.path === 'live'
  const { focus, others } = splitTrees(trees, 'origin/main', isLive)
  expect(focus?.path).toBe('here')
  expect(others.map(one => one.path)).toEqual(['live', 'dirty', 'main', 'old'])
  expect(othersText(others, isLive)).toBe('其他 4 个分支 · 2 个有改动 · 1 个正在修改')
  // 看别的仓库时没有当前分支：选最值得看的，主分支和丢失的不抢先。
  const away = trees.filter(one => !one.isCurrent)
  expect(splitTrees(away, 'origin/main', () => false).focus?.path).toBe('dirty')
  expect(splitTrees([tree('main', { total: 3 }), tree('a', { isMissing: true })], 'main', () => false).focus?.path).toBe('main')
  expect(splitTrees([], null, () => false)).toEqual({ focus: null, others: [] })
  // 主分支是橙色，其他颜色依次轮换；没有主分支时以主目录为准。
  expect([...tintsOf(trees, 'origin/main').values()]).toEqual([0, 1, 2, 3, 4])
  expect(tintsOf(trees, null).get('main')).toBe(0)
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

test('开始修改只换标记层，不动缩略图', () => {
  const map = summarize('D:/a', parseNodes('m 4 a b\nb 3 r\na 2 r\nr 1\n'), ['b'])
  const spot = (isLive: boolean) => [{ hash: 'b', isLive, isCurrent: false }]
  expect(marksSvg(map, 400, spot(true), null, false)).toContain('class="w"')
  expect(marksSvg(map, 400, spot(false), null, false)).not.toContain('class="w"')
  expect(overviewSvg(map, 400, [], null)).not.toContain('class="vr"')
})
