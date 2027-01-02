import { expect, test } from 'claude-code/testing'
import { lightOf, othersText, splitTrees, tintsOf, trunkText } from '../hooks/focus'
import { progressOf } from '../hooks/vine'
import { arrange, limbCells, limbSvg, without } from '../hooks/limbs'
import { marksSvg, overviewSvg, parseNodes, rowAt, summarize } from '../hooks/overview'
import type { Pull, Pulls, Tree } from '../types'
import { engine, pane, panes, saved, settle, start } from './engine'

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

test('开启 PR 状态后：说明其他分支时先写要紧的', () => {
  const pull = (number: number, over: Partial<Pull>): Pull => ({
    number, title: '', url: '', state: 'open', checks: 'pass', review: 'approved', isConflict: false, isSettling: false, head: '', ...over,
  })
  const byBranch = {
    done: pull(1, { state: 'merged', head: 'done' }), ready: pull(2, {}), red: pull(3, { checks: 'fail' }),
    clash: pull(4, { isConflict: true }), again: pull(5, { state: 'merged', head: 'again' }),
  }
  const names = Object.keys(byBranch)
  const pulls: Pulls = { root: '', branches: Object.fromEntries(names.map(one => [`${one}\n${one}`, one])), byBranch, at: 1, problem: null }
  const pushed = { upstream: 'origin/x', toPush: 0, toPull: 0 }
  const trees = [
    tree('here', { isCurrent: true }), tree('done', { ...pushed, committedAt: 9 }), tree('ready', { ...pushed, committedAt: 8 }),
    tree('red', { ...pushed, committedAt: 2 }), tree('clash', { ...pushed, committedAt: 1 }),
    tree('again', { ...pushed, total: 1 }),
  ]
  const steps = (one: Tree) => progressOf(one, pulls, 'origin/main', ['origin'])
  const { others } = splitTrees(trees, 'origin/main', () => false)
  expect(others.map(one => one.path)).toEqual(['again', 'done', 'ready', 'red', 'clash'])
  expect(othersText(others, () => false, steps)).toBe('其他 5 个分支 · 1 个检查失败 · 1 个有冲突 · 1 个可以合并 · 1 个有改动')
  expect(others.map(one => lightOf(one, steps(one), 'origin/main'))).toEqual(['warning', 'success', 'success', 'error', 'error'])
})

test('圆点和主分支的说明', () => {
  const light = (over: Partial<Tree>) => {
    const one = tree('main', { isCurrent: true, ahead: 0, upstream: 'origin/main', toPush: 0, toPull: 0, ...over })
    return `${lightOf(one, progressOf(one, null, 'origin/main', ['origin']), 'origin/main')} ${trunkText(one)}`
  }
  expect(light({})).toBe('success 已与 origin/main 同步')
  expect(light({ toPush: 2 })).toBe('warning 2 个提交待推送')
  expect(light({ toPull: 3 })).toBe('success 3 个提交待拉取')
  expect(light({ toPush: null, toPull: null })).toBe('success origin/main 已不存在')
  expect(light({ upstream: null, toPush: null, toPull: null })).toBe('success ')
  expect(light({ total: 1 }).startsWith('warning')).toBe(true)
  expect(light({ isMissing: true }).startsWith('error')).toBe(true)
  // 普通分支：有提交没推送是黄色，推送完是绿色。
  expect(light({ branch: 'x', upstream: 'origin/x', toPush: 1, ahead: 1 }).startsWith('warning')).toBe(true)
  expect(light({ branch: 'x', upstream: 'origin/x', ahead: 1 }).startsWith('success')).toBe(true)
})

test('看别的仓库时标明「最近在用」；滚动会记下画面动了几次', async ($, on) => {
  panes.isOpen = true
  engine(on, false)
  await $.session.start(start)
  await settle()
  await $.command.run({ command: 'worktrees', args: 'D:\\other' } as any)
  await settle()
  const ui = await $.ui.mount({ ...pane('dock'), surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '最近在用' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '当前会话' })).toBeUndefined()
  await ui.unmount()
  const moved = await $.ui.mount({ ...pane('dock'), surface: 'desktop', props: { ...pane('dock').props, scroll: { offset: 6, bodyRows: 30 } } })
  await ($.ui as any).scroll({
    component: 'Pane', requestId: 'worktree-panel', offset: 9, by: 3, bodyRows: 30, contentRows: 60, origin: { kind: 'person' },
  })
  await settle()
  const { wheel } = saved.get('probe') as any
  expect([wheel.last.offset, wheel.last.drawn, wheel.last.isKept, wheel.last.moves > 0]).toEqual([9, 6, 0, true])
  await moved.unmount()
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
  // 突出的那个和它长出来的那一枝排到最前。
  expect(arrange(trees, 'origin/main', 'old').map(one => one.tree?.path)).toEqual(['main', 'old', 'child', 'new'])
  expect(arrange([...trees, tree('top', {})], 'origin/main', 'child').map(one => one.tree?.path)).toEqual(['main', 'child', 'new', 'top', 'old'])
  // 收起中间一根时，接在它上面的改接到更下面，不会跟着消失。
  const left = arrange(without(trees, trees.filter(one => one.path === 'new')), 'origin/main')
  expect(left.map(one => [one.tree?.path, one.depth])).toEqual([['main', 0], ['child', 1], ['old', 1]])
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
