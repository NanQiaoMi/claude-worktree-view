import { expect, test } from 'claude-code/testing'

import { BAND, engine, hold, openCount, pane, panes, settle, start } from './engine'
import { addActivity, compareSnapshots, treeOf } from '../hooks/git'
import type { Tree } from '../types'

test('四种界面都能画出每个工作树的状态', async ($, on) => {
  const seen = engine(on, true)
  await $.session.start(start)
  await settle()
  await $.command.run({ command: 'worktrees', args: '' } as any)
  await settle()

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...pane('dock'), surface })
    // 竖着的枝干图一直在：当前分支、其他分支和主干都不用先展开。
    expect(await ui.find({ type: 'Text', text: /其他 2 个分支/ })).toBeDefined()
    expect(await ui.find({ key: 'others' })).toBeUndefined()
    if (surface === 'terminal') expect(await ui.find({ type: 'Text', text: /^(├|╰)─*●/ })).toBeDefined()
    else {
      const arts = (await ui.findAll({ type: 'Svg' })).map((one: any) => one.props.alt)
      // 每个分支只出现一次，下面写着最近提交。
      expect((await ui.findAll({ type: 'Text', text: /· 修复 歌词$/ } as any)).length).toBe(2)
      expect([arts.filter((one: string) => one === '主干').length, arts.filter((one: string) => one === '第 1 级分支').length]).toEqual([1, 1])
    }
    expect((await ui.findAll({ type: 'Text', text: '当前会话' })).length).toBe(1)
    expect((await ui.findAll({ key: 'toggle:D:/仓库 一/app' } as any)).length).toBe(1)
    // 目录已丢失的收成一行，点开才列出来。
    expect(await ui.find({ type: 'Text', text: '1 个工作树的目录已丢失' })).toBeDefined()
    expect(await ui.find({ key: 'toggle:D:/仓库 一/lost' })).toBeUndefined()
    await ui.press({ key: 'lost' })
    expect(await ui.find({ key: 'toggle:D:/仓库 一/lost' })).toBeDefined()
    for (const text of [/fix\/歌词/, /游离 @ccccccc/, /目录已丢失/, /当前会话/, /冲突 1/, /已锁定/, /干净/, /^主分支$/]) {
      expect(await ui.find({ type: 'Text', text })).toBeDefined()
    }
    await ui.press({ key: 'toggle:D:/仓库 一/app-fix' })
    // 桌面端的详情逐行淡入，等它播放完。
    const at = surface === 'desktop' ? { in: 'unfold:D:/仓库 一/app-fix' } : {}
    if (surface === 'desktop') await (ui as any).advance(1000)
    for (const text of [/暂存 2/, /新增 1/]) expect(await ui.find({ type: 'Text', text })).toBeDefined()
    for (const text of [/2 个提交待推送，1 个提交待拉取/, /已 暂存\.ts/, /^new\.ts$/, /新 文件\.md/]) {
      expect(await ui.find({ type: 'Text', text, ...at })).toBeDefined()
    }
    await ui.press({ key: 'toggle:D:/仓库 一/app-fix' })
    await ui.press({ key: 'lost' })
    await ui.unmount()
  }

  const widget = await $.ui.mount({ ...pane('widget'), surface: 'desktop' })
  expect(await widget.find({ type: 'Text', text: /1 个有改动/ })).toBeDefined()
  await widget.unmount()

  // 只读保证：只允许这几个查询命令。
  const allowed = ['worktree list', 'symbolic-ref --quiet', 'rev-parse --show-toplevel', 'rev-parse --verify', 'status --porcelain=v2', 'log -1', 'diff --no-ext-diff', 'rev-list --left-right', 'log --topo-order', 'log --no-walk=unsorted', 'rev-list --topo-order', 'ls-files --others', 'remote']
  for (const argv of seen) {
    expect(argv.slice(0, 3)).toEqual(['git', '--no-optional-locks', '-C'])
    expect(allowed.includes(argv.slice(4, 6).join(' '))).toBe(true)
    if (['log', 'rev-list', 'diff'].includes(argv[4] ?? '')) expect(argv.at(-1)).toBe('--')
  }
})

test('Claude 编辑文件时，对应的分支和文件实时点亮', async ($, on) => {
  engine(on, true)
  await $.session.start(start)
  await settle()
  const release = hold()
  const call = $.tool.call({ tool: 'Edit', file_path: 'D:\\仓库 一\\app-fix\\已 暂存.ts', old_string: 'a', new_string: 'b' } as any)
  await settle()

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const hasClient = surface === 'terminal' || surface === 'desktop'
    const ui = await $.ui.mount({ ...pane('dock'), surface })
    expect(await ui.find({ type: 'Text', text: /1 个正在修改/ })).toBeDefined()
    if (hasClient) {
      if (surface === 'terminal') {
        expect(await ui.find({ key: 'limb:D:/仓库 一/app-fix' })).toBeDefined()
      }
      expect(await ui.find({ key: 'limb:D:/仓库 一/app' })).toBeUndefined()
      expect(await ui.find({ key: 'live:D:/仓库 一/app-fix' })).toBeDefined()
    } else {
      expect(await ui.find({ type: 'Text', text: /Claude 正在编辑 已 暂存\.ts/ })).toBeDefined()
    }
    await ui.unmount()
    const band = await $.ui.mount({ ...BAND, surface } as any)
    expect(await band.find({ type: 'Text', text: /^fix\/歌词$/ })).toBeDefined()
    await band.unmount()
  }
  release()
  await call
  await settle()
  const after = await $.ui.mount({
    ...pane('dock'), surface: 'mobile', props: { ...pane('dock').props, bodyColumns: 90 },
  })
  expect(await after.find({ type: 'Text', text: /Claude 刚改过 已 暂存\.ts/ })).toBeDefined()
  await after.press({ key: 'toggle:D:/仓库 一/app-fix' })
  const shown = JSON.stringify((await after.findAll({ type: 'Text' })).map((one: any) => one.text))
  expect(shown).toContain('+12')
  await after.unmount()
})

const tree = (over: Partial<Tree>): Tree => ({
  path: 'D:/a', name: 'a', branch: 'main', head: '1111111', isMain: true, isCurrent: false,
  isLocked: false, isMissing: false, problem: null,
  counts: { staged: 0, edited: 0, untracked: 0, conflict: 0 }, total: 0, changes: [],
  editedAt: 0, editedFile: '', added: 0, removed: 0, upstream: null, toPush: null,
  toPull: null, ahead: 0, behind: 0, parent: null, subject: '', committedAt: 0, ...over,
})

test('活动记录能区分修改、提交、切换、新建和移除', () => {
  const now = 1_800_000_000_000
  const snap = (...trees: Tree[]) => ({ root: 'D:/a', name: 'a', base: null, baseHead: '', baseSubject: '', baseAt: 0, remotes: [], trees })
  const kinds = (a: Tree[], b: Tree[]) =>
    compareSnapshots(snap(...a), snap(...b), now).map(one => one.kind)
  const was = tree({})
  expect(kinds([was], [was])).toEqual([])
  expect(kinds([was], [tree({ editedAt: now - 1000, editedFile: 'x' })])).toEqual(['edit'])
  expect(kinds([was], [tree({ head: '2', committedAt: now - 1000 })])).toEqual(['commit'])
  expect(kinds([was], [tree({ head: '2', committedAt: 5 })])).toEqual(['move'])
  expect(kinds([was], [tree({ branch: 'b', head: '2' })])).toEqual(['switch'])
  expect(kinds([was], [was, tree({ path: 'D:/b' })])).toEqual(['added'])
  expect(kinds([was, tree({ path: 'D:/b' })], [was])).toEqual(['removed'])
  const edit = { at: 1, kind: 'edit', tree: 'D:/a', branch: 'main', text: 'x' } as const
  expect(addActivity([edit], [{ ...edit, at: 2 }]).length).toBe(1)
  expect(treeOf([was, tree({ path: 'D:/a/.claude/worktrees/b' })], 'D:\\a\\.claude\\worktrees\\b\\x.ts')?.path)
    .toBe('D:/a/.claude/worktrees/b')
})

test('不在仓库里时自动显示用过的仓库，状态条可打开面板', async ($, on) => {
  engine(on, false, { 'D:/none': {}, 'D:/other': {} })
  await $.session.start(start)
  await settle()
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    panes.isOpen = false
    const band = await $.ui.mount({ ...BAND, surface } as any)
    expect(await band.find({ type: 'Text', text: /^fix\/歌词$/ })).toBeDefined()
    const before = openCount()
    await band.press({ key: 'open-pane' })
    await settle()
    expect(openCount()).toBe(before + 1)
    // 同一个按钮再按一次就关掉。
    expect((await band.find({ key: 'open-pane' }) as any).props.label).toBe('关闭面板')
    await band.press({ key: 'open-pane' })
    await settle()
    expect([openCount(), panes.isOpen]).toEqual([before + 1, false])
    expect((await band.find({ key: 'open-pane' }) as any).props.label).not.toBe('关闭面板')
    await band.unmount()
  }
})

test('面板右上角能关闭面板', async ($, on) => {
  engine(on, true)
  await $.session.start(start)
  await settle()
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    panes.isOpen = true
    const ui = await $.ui.mount({ ...pane('dock'), surface })
    await ui.press({ key: 'close-pane' })
    await settle()
    expect(panes.isOpen).toBe(false)
    await ui.unmount()
  }
  panes.isOpen = true
})

test('不在仓库里时给出提示，并能添加仓库', async ($, on) => {
  engine(on, false)
  await $.session.start(start)
  await settle()
  const ui = await $.ui.mount({ ...pane('dock'), surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /不在 Git 仓库里/ })).toBeDefined()
  await $.command.run({ command: 'worktrees', args: 'D:\\other' } as any)
  await settle()
  expect(await ui.find({ key: 'add-path' })).toBeUndefined()
  await ui.unmount()
})
