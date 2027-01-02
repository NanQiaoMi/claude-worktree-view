import { expect, test } from 'claude-code/testing'

import { BAND, engine, gh, openCount, pane, panes, remote, seat, settle, start } from './engine'
import { progressOf, vineBlots, vineCells, vineSvg } from '../hooks/vine'
import type { Pull, Pulls, Tree } from '../types'

const tree = (over: Partial<Tree> = {}): Tree => ({
  path: '/a', name: 'a', branch: 'x', head: 'h1', isMain: false, isCurrent: false,
  isLocked: false, isMissing: false, problem: null,
  counts: { staged: 0, edited: 0, untracked: 0, conflict: 0 }, total: 0, changes: [],
  editedAt: 0, editedFile: '', added: 0, removed: 0, upstream: 'origin/x', toPush: 0,
  toPull: 0, ahead: 3, behind: 0, parent: null, subject: '', committedAt: 0, ...over,
})
const pull = (over: Partial<Pull> = {}): Pull => ({
  number: 6, title: '标题', url: 'https://github.com/me/app/pull/6', state: 'open', checks: 'pass',
  review: 'approved', isConflict: false, isSettling: false, head: 'h1', ...over,
})
const pulls = (one: Pull | null): Pulls => ({
  root: '/r', branches: { '/a\nx': 'x' }, byBranch: one === null ? {} : { x: one }, at: 1, problem: null,
})
/** 每一步的状态缩成一个字母，后面是说明 */
const brief = (over: Partial<Tree>, asked: Pulls | null, base = 'origin/main') => {
  const found = progressOf(tree(over), asked, base, ['origin'])
  return found === null ? null
    : `${found.stages.map(one => one.state[0]).join('')} ${found.at} ${found.tone} ${found.text}`
}

test('没开启 PR 状态：只有提交和推送两步', () => {
  expect(brief({}, null)).toBe('dd 1 go 已推送')
  expect(brief({ toPush: 2 }, null)).toBe('dn 1 go 2 个提交还没推送')
  expect(brief({ upstream: null, toPush: null }, null)).toBe('dn 1 go 3 个提交还没推送')
  // 刚从主分支切出来的分支跟踪着主分支，不算推送过。
  expect(brief({ upstream: 'origin/main', toPush: 3 }, null)).toBe('dn 1 go 3 个提交还没推送')
  expect(brief({ upstream: 'origin/main', toPush: 1, ahead: 1 }, null, 'main')).toBe('dn 1 go 1 个提交还没推送')
  expect(brief({ upstream: null, toPush: null, ahead: 0 }, null)).toBe('nt 0 go 还没有新提交')
  expect(brief({ upstream: null, toPush: null, ahead: 0, total: 4 }, null)).toBe('nt 0 go 4 个未提交')
  expect(brief({ toPush: null }, null)).toBe('dn 1 go 远程分支已删除')
  // 跟踪的是另一个本地分支，名字里带斜杠也不算推送过。
  expect(brief({ upstream: 'feature/parent' }, null)).toBe('dn 1 go 3 个提交还没推送')
})

test('主分支、游离和读不到的工作树没有进度', () => {
  expect(brief({ branch: 'main' }, null)).toBe(null)
  expect(brief({ branch: 'main' }, null, 'main')).toBe(null)
  expect(brief({ branch: null }, null)).toBe(null)
  expect(brief({ isMissing: true }, null)).toBe(null)
  expect(brief({ problem: '坏了' }, null)).toBe(null)
})

test('有 PR 时依次走过检查、审查、合并', () => {
  const at = (over: Partial<Pull>, here: Partial<Tree> = {}) => brief(here, pulls(pull(over)))
  expect(brief({}, pulls(null))).toBe('ddnttt 2 go 已推送，还没有 PR')
  expect(at({ state: 'draft' })).toBe('ddnddt 2 go 草稿')
  expect(at({ checks: 'wait', review: 'required' })).toBe('dddntt 3 go 检查正在跑')
  expect(at({ checks: 'fail' })).toBe('dddbdt 3 bad 检查失败')
  expect(at({ review: 'required' })).toBe('ddddnt 4 go 等待审查')
  expect(at({ review: 'changes' })).toBe('ddddbt 4 bad 要求修改')
  expect(at({})).toBe('dddddn 5 go 可以合并')
  expect(at({ checks: null, review: null })).toBe('dddssn 5 go 可以合并')
  expect(at({ isConflict: true })).toBe('dddddb 5 bad 有冲突')
  // 检查还在跑，但冲突已经出现：两处都要看得到。
  expect(at({ checks: 'wait', isConflict: true })).toBe('dddndb 3 bad 检查正在跑 · 有冲突')
  expect(at({ state: 'merged', checks: null, review: null })).toBe('dddssd 5 done 已合并')
  expect(at({ state: 'merged' }, { toPush: null })).toBe('dddddd 5 done 已合并')
  expect(at({ state: 'closed' })).toBe('ddnttt 2 off 已关闭')
  // 没设置跟踪、但 PR 里不是本地这份代码：不能说可以合并。
  expect(at({}, { upstream: null, toPush: null, head: 'h2' })).toBe('dntttt 1 go 本地代码和 PR 里的不同')
  expect(at({}, { upstream: null, toPush: null })).toBe('dddddn 5 go 可以合并')
  // 又有新提交：PR 里的检查结果是旧代码的，退回推送这一步。
  expect(at({}, { toPush: 2 })).toBe('dntttt 1 go 2 个提交还没推送')
})

test('枝条图：只有现在这一步在动，合并后开花，卡住时标红', () => {
  const draw = (over: Partial<Pull>, here: Partial<Tree> = {}, from: number | null = null, size = 420) => {
    const found = progressOf(tree(here), pulls(pull(over)), 'origin/main', ['origin'])
    if (found === null) throw new Error('没有进度')
    return vineSvg(found, 2, size, from).source
  }
  const count = (text: string, part: string) => text.split(part).length - 1
  const waiting = draw({ checks: 'wait' })
  expect(count(waiting, 'class="w"')).toBe(1)
  expect(count(waiting, 'class="sap"')).toBe(1)
  expect(waiting).toContain('prefers-reduced-motion')
  expect(waiting).toContain('prefers-color-scheme:dark')
  const failed = draw({ checks: 'fail' })
  expect(failed).toContain('#D9534F')
  expect(failed.includes('class="sap"')).toBe(false)
  const merged = draw({ state: 'merged' })
  expect(count(merged, '<ellipse')).toBe(6)
  expect(merged.includes('stroke-dasharray')).toBe(false)
  // 四步都写字；PR 开着又有新提交时，云变回还没推送，旧的检查结果不再算数。
  for (const text of ['已推送', '检查中', '已批准', '合并']) expect(waiting).toContain(`>${text}</text>`)
  const behind = draw({}, { toPush: 2 })
  expect(behind).toContain('>差 2 个</text>')
  expect(behind.includes('检查通过')).toBe(false)
  // 合并了不等于检查都过了：没过的不打勾。
  expect(draw({ state: 'merged', checks: 'fail', review: 'required' })).toContain('>检查没过</text>')
  // 长出来的动画只在给出起点时才有。
  expect(draw({ state: 'merged' }, {}, 4)).toContain('@keyframes gr')
  expect(merged.includes('@keyframes gr')).toBe(false)
  // 面板常见的窄度下四步都写得下，再窄就只写现在这一步。
  expect(count(draw({ checks: 'wait' }, {}, null, 260), '<text')).toBe(4)
  expect(count(draw({ checks: 'wait' }, {}, null, 210), '<text')).toBe(1)
  for (const source of [waiting, failed, merged]) expect(/NaN|undefined/.test(source)).toBe(false)
})

test('开 PR 之前：空心珠是还在本机的提交，推送完云打勾', () => {
  const draw = (here: Partial<Tree>, asked: Pulls | null = null) =>
    vineSvg(progressOf(tree(here), asked, 'origin/main', ['origin'])!, 2, 300, null).source
  const count = (text: string, part: string) => text.split(part).length - 1
  const beads = (here: Partial<Tree>) => [count(draw(here), 'class="old"'), count(draw(here), 'class="new"')]
  expect(beads({ toPush: 2 })).toEqual([1, 2])
  expect(beads({ upstream: null, toPush: null, ahead: 24 })).toEqual([0, 10])
  // 比例再悬殊，两种也都看得到。
  expect(beads({ ahead: 200, toPush: 1 })).toEqual([9, 1])
  expect(beads({})).toEqual([3, 0])
  // 远程分支删掉后数不出差几个，不能说已经推送。
  expect(beads({ toPush: null })).toEqual([0, 3])
  expect(draw({ upstream: null, toPush: null, ahead: 24 })).toContain('>24 个提交还在本机</text>')
  // 没查过 PR 时不知道有没有，只说已经推送；没有新提交时也开不了。
  expect(draw({})).toContain('>3 个提交已推送</text>')
  expect(draw({}).includes('可以开 PR')).toBe(false)
  expect(draw({}, pulls(null))).toContain('可以开 PR 了')
  expect(draw({ ahead: 0 }, pulls(null)).includes('可以开 PR')).toBe(false)
  expect(brief({ ahead: 0 }, pulls(null))).toBe('dd 1 go 已推送，没有新提交')
  for (const here of [{}, { toPush: 1 }, { ahead: 0 }, { ahead: null, toPush: 0 }, { ahead: null, upstream: null, toPush: null }]) {
    expect(/NaN|undefined/.test(draw(here))).toBe(false)
  }
})

test('终端和小窗的画法', () => {
  const look = (over: Partial<Pull>, here: Partial<Tree> = {}) => progressOf(tree(here), pulls(pull(over)), 'origin/main', ['origin'])!
  const text = (over: Partial<Pull>, here: Partial<Tree> = {}) => vineCells(look(over, here)).map(one => one.text).join('')
  expect(text({ checks: 'wait', review: 'required' })).toBe('◆━●━◉┄○┄◇')
  expect(text({ checks: 'fail' })).toBe('◆━●━✕┄●┄◇')
  expect(text({ state: 'merged', checks: null, review: null })).toBe('◆━●━·━·━◆')
  // 还没开 PR：珠子是提交，最多 4 颗；终点是 GitHub，推送完换成 PR。
  const early = (here: Partial<Tree>, asked: Pulls | null = null) =>
    vineCells(progressOf(tree(here), asked, 'origin/main', ['origin'])!).map(one => one.text).join('')
  expect(early({ toPush: 1 })).toBe('◆━●━●━○━◉┄◇')
  expect(early({ upstream: null, toPush: null, ahead: 24 })).toBe('◆━○━○━○━○━◉┄◇')
  expect(early({ upstream: null, toPush: null, ahead: 0 })).toBe('◆┄◉')
  expect(early({})).toBe('◆━●━●━●')
  expect(early({}, pulls(null))).toBe('◆━●━●━●┄◇')
  expect(early({ ahead: 0 }, pulls(null))).toBe('◆━●')
  for (const over of [{ checks: 'wait' }, { checks: 'fail' }, { state: 'merged' }, { state: 'closed' }] as const) {
    const { art: blots, flow } = vineBlots(look(over), 2, 300)
    expect(flow.path.at(-1)?.[0]).toBe(flow.at[0])
    expect(blots.length).toBeLessThan(600)
    expect(blots.flatMap(one => one.slice(0, 4)).every(one => Number.isFinite(one) && Number(one) >= 0)).toBe(true)
  }
})

test('四种界面和小窗都画出推送进度；有新提交没推送时写明', async ($, on) => {
  panes.isOpen = false
  remote.ab = '+2 -1'
  seat.at = 'D:/仓库 一/app-fix'
  gh.answer = null
  engine(on, true)
  await $.session.start(start)
  await settle()
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...pane('dock'), surface }) as any
    if (surface === 'terminal') {
      expect(await ui.find({ type: 'Text', text: /◆.*○━◉┄◇/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /2 个提交还没推送/ })).toBeDefined()
    } else expect(JSON.stringify(await ui.findAll({ type: 'Svg' }))).toContain('推送进度：第 2 步，共 2 步，2 个提交还没推送')
    await ui.unmount()
  }
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as any)
  expect(await band.find({ type: 'Text', text: /冲突 1$/ })).toBeDefined()
  await band.unmount()
  // 小窗只画当前分支：枝条、现在这一步、收成一行的其他分支；点那一行会打开大面板并展开。
  const ui = await $.ui.mount({
    plugin: 'worktree-view', component: 'BesidePrompt', surface: 'desktop',
    props: { maxColumns: 8, floatRows: 40, floatColumns: 90, isWorking: false, view: {} },
  } as any) as any
  await ui.resize({ in: 'float', columns: 42, rows: 13 })
  for (const text of ['fix/歌词', '2 个提交还没推送', '其他 2 个分支']) {
    expect(await ui.find({ type: 'Text', text, in: 'float' })).toBeDefined()
  }
  const opens = openCount()
  await ui.pointer({ in: 'float', type: 'down', x: 5, y: 8, button: 'left' })
  await settle()
  expect(openCount()).toBe(opens + 1)
  await ui.unmount()
  const panel = await $.ui.mount({ ...pane('dock'), surface: 'desktop' }) as any
  expect(await panel.find({ key: 'toggle:D:/仓库 一/app' })).toBeDefined()
  await panel.unmount()
})
