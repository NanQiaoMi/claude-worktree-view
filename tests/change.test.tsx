import { expect, test } from 'claude-code/testing'

import { advanceMoves, arrangeWithGone, NO_MOVES, noteMoves } from '../hooks/change'
import { arrange, limbSvg } from '../hooks/limbs'
import { mergeLines } from '../hooks/unfold'
import type { DetailRow } from '../hooks/unfold'
import type { Tree } from '../types'
import { engine, hideTree, pane, passTime, settle, start } from './engine'

const tree = (path: string, over: Partial<Tree> = {}): Tree => ({
  path, name: path, branch: path, head: path, isMain: false, isCurrent: false,
  isLocked: false, isMissing: false, problem: null,
  counts: { staged: 0, edited: 0, untracked: 0, conflict: 0 }, total: 0, changes: [],
  editedAt: 0, editedFile: '', added: 0, removed: 0, upstream: null, toPush: null,
  toPull: null, ahead: 1, behind: 0, parent: null, subject: '', committedAt: 0, ...over,
})
const snap = (root: string, ...trees: Tree[]) =>
  ({ root, name: root, base: 'main', baseHead: '', baseSubject: '', baseAt: 0, remotes: [], trees })
const main = tree('main', { isMain: true, ahead: 0 })

test('移除的工作树先留在原位，时间到了再收掉；换仓库不算', () => {
  const a = tree('a', { behind: 1 })
  const child = tree('child', { parent: 'a' })
  const b = tree('b', { behind: 5 })
  const before = snap('D:/r', main, a, child, b)
  const after = snap('D:/r', main, { ...child, parent: null }, b)
  const pathsOf = (limbs: ReturnType<typeof arrange>) => limbs.map(one => [one.tree?.path, one.depth])

  const moves = noteMoves(NO_MOVES, before, after, 1000)
  expect(moves.gone.map(one => one.tree.path)).toEqual(['a'])
  // 播放期间和移除前排得一样，从它长出的分支也还在原来那一级。
  expect(pathsOf(arrangeWithGone(after.trees, 'main', moves.gone))).toEqual(pathsOf(arrange(before.trees, 'main')))
  expect(advanceMoves(moves, 1500)).toBe(moves)
  expect(advanceMoves(moves, 2100).gone).toEqual([])
  expect(noteMoves(moves, before, snap('D:/other', main), 1000)).toEqual(NO_MOVES)
  // 主干自己被移除时不播，直接显示现在的样子。
  const noTrunk = noteMoves(NO_MOVES, snap('D:/r', main, b), snap('D:/r', b), 0)
  expect(pathsOf(arrangeWithGone([b], 'main', noTrunk.gone))).toEqual(pathsOf(arrange([b], 'main')))
})

test('新增的工作树按时间一步步换回平常的样子；中途又移除就不再算新增', () => {
  const a = tree('a')
  const moves = noteMoves(NO_MOVES, snap('D:/r', main), snap('D:/r', main, a), 0)
  const stepAt = (now: number) => advanceMoves(moves, now).came.map(one => one.step)
  expect([stepAt(500), stepAt(1100), stepAt(2000), stepAt(6000)]).toEqual([[0], [1], [2], []])
  const back = noteMoves(moves, snap('D:/r', main, a), snap('D:/r', main), 500)
  expect([back.came.length, back.gone.length]).toEqual([0, 1])
})

test('枝条长出和缩回时，主干和旁边的线不参与；减少动态时直接是结果', () => {
  const limb = arrange([main, tree('a')], 'main')[1]
  if (limb === undefined) throw new Error('缺少枝条')
  const look = { isLive: false, isCurrent: false, health: 'good' } as const
  for (const shift of ['in', 'out'] as const) {
    const svg = limbSvg(limb, { ...look, shift })
    expect(svg).not.toContain('.tk{')
    expect(svg).toContain('.br{animation')
    expect(svg.match(/<g[ >]/g)?.length).toBe(svg.match(/<\/g>/g)?.length)
    expect(svg).toContain(shift === 'in' ? '{.br,.nd{animation:none}}' : '{.nd,.br{display:none}}')
  }
  // 整棵树正在进场时不叠第二套动画。
  expect(limbSvg(limb, { ...look, order: 1, shift: 'in' })).toContain('.tk{')
})

test('详情里新出现的文件淡入，不再有改动的留在原处淡出；没列全时直接换', () => {
  const file = (name: string): DetailRow =>
    ({ kind: 'file', word: '改', tone: 'warning', name, folder: '', side: '', isHot: false })
  const was = mergeLines([], [file('a'), file('b'), file('c')], 0, true)
  const now = mergeLines(was, [file('a'), file('d'), file('c')], 9, false)
  expect(now.map(one => [one.key, one.kind])).toEqual([['/a', 'keep'], ['/b', 'out'], ['/d', 'in'], ['/c', 'keep']])
  // 只是顺序变了不算新增。
  expect(mergeLines(was, [file('c'), file('a'), file('b')], 9, false).every(one => one.kind === 'keep')).toBe(true)
  // 正在消失的又出现：重新淡入，不会同时有两行。
  expect(mergeLines(now, [file('b')], 12, false).filter(one => one.key === '/b').map(one => one.kind)).toEqual(['in'])
  expect(mergeLines(was, [file('d')], 9, true).map(one => one.kind)).toEqual(['keep'])
})

test('面板上真的移除再新建一个工作树：先播放，播完恢复平常', async ($, on) => {
  engine(on, true)
  await $.session.start(start)
  await settle()
  const FIX = 'D:/仓库 一/app-fix'
  const refresh = async (ui: any) => { await ui.press({ key: 'refresh' }); await settle() }
  const ui = await $.ui.mount({ ...pane('dock'), surface: 'desktop' }) as any
  passTime(5000)
  await refresh(ui)
  // 打开面板不算新增。
  expect(await ui.find({ key: `in:${FIX}` })).toBeUndefined()

  hideTree(FIX)
  await refresh(ui)
  const inside = { type: 'Text', in: `out:${FIX}` }
  expect(await ui.find({ ...inside, text: '已移除' })).toBeDefined()
  expect(await ui.find({ key: `toggle:${FIX}` })).toBeUndefined()
  await ui.advance(1100)
  expect(await ui.find({ ...inside, text: '已移除' })).toBeUndefined()
  passTime(1200)
  await refresh(ui)
  expect(await ui.find({ key: `out:${FIX}` })).toBeUndefined()

  hideTree(null)
  await refresh(ui)
  expect(await ui.find({ key: `in:${FIX}` })).toBeDefined()
  await ui.advance(800)
  expect(await ui.find({ type: 'Text', in: `in:${FIX}`, text: 'fix/歌词' })).toBeDefined()
  passTime(1200)
  await refresh(ui)
  expect(await ui.find({ key: `in:${FIX}` })).toBeUndefined()
  expect(await ui.find({ key: `toggle:${FIX}` })).toBeDefined()
  const tags = async () => (await ui.findAll({ type: 'Text' })).filter((one: any) => one.text === '新建').length
  // 「最近活动」里也有一个「新建」，分支旁边的那个过几秒消失。
  const early = await tags()
  passTime(5000)
  await refresh(ui)
  expect(early - await tags()).toBe(1)
  await ui.unmount()

  // 其他界面不播，直接是结果。
  hideTree(FIX)
  const phone = await $.ui.mount({ ...pane('dock'), surface: 'mobile' }) as any
  await refresh(phone)
  expect(await phone.find({ key: `toggle:${FIX}` })).toBeUndefined()
  expect(await phone.find({ key: `out:${FIX}` })).toBeUndefined()
  await phone.unmount()
  hideTree(null)
})
