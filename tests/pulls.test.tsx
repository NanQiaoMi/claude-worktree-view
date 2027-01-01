import { expect, test } from 'claude-code/testing'

import { engine, gh, pane, panes, passTime, remote, settle, start } from './engine'
import {
  askArgs, CALM_MS, comparePulls, explain, FEW, keyOf, mainRemote, MANY, parseAnswer, parseRemotes, pullOf, pullWords, remoteBranches,
  SOON_MS, waitFor,
} from '../hooks/pulls'
import type { Pull, Pulls, Tree } from '../types'

const tree = (over: Partial<Tree>): Tree => ({
  path: '/a', name: 'a', branch: 'x', head: 'h1', isMain: false, isCurrent: false,
  isLocked: false, isMissing: false, problem: null,
  counts: { staged: 0, edited: 0, untracked: 0, conflict: 0 }, total: 0, changes: [],
  editedAt: 0, editedFile: '', added: 0, removed: 0, upstream: null, toPush: null,
  toPull: null, ahead: 0, behind: 0, parent: null, subject: '', committedAt: 0, ...over,
})
const pull = (over: Partial<Pull> = {}): Pull => ({
  number: 6, title: '标题', url: 'https://github.com/me/app/pull/6', state: 'open', checks: null,
  review: null, isConflict: false, isSettling: false, head: 'h1', ...over,
})
const pulls = (one: Pull | null, over: Partial<Pulls> = {}): Pulls => ({
  root: '/r', branches: { '/a\nx': 'x' }, byBranch: one === null ? {} : { x: one }, at: 1, problem: null, ...over,
})
const raw = (over: object = {}) => ({
  number: 6, title: '歌词', url: 'https://github.com/me/app/pull/6', state: 'OPEN', isDraft: false,
  mergeable: 'MERGEABLE', reviewDecision: null, headRefOid: 'bbbbbbb2', headRepositoryOwner: { login: 'Me' },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: 'PENDING' } } }] }, ...over,
})
const answer = (...nodes: object[]) => JSON.stringify({
  data: { repository: { b0: { nodes } }, rateLimit: { remaining: 4000, resetAt: '2027-01-01T00:00:00Z' } },
})

test('远程地址：三种写法都认得，有上游仓库时用上游', () => {
  const found = parseRemotes([
    'origin\tgit@github.com:me/app.git (fetch)', 'origin\tgit@github.com:me/app.git (push)',
    'upstream\thttps://token@github.com/them/app (fetch)', 'work\tssh://git@ssh.github.com:443/co/app.js.git (fetch)',
    'disk\t/srv/git/app.git (fetch)', 'win\tD:/git/app.git (fetch)', '',
  ].join('\n'))
  expect(found.map(one => `${one.name} ${one.host} ${one.owner}/${one.repo}`)).toEqual([
    'origin github.com me/app', 'upstream github.com them/app', 'work github.com co/app.js',
  ])
  expect(mainRemote(found)?.owner).toBe('them')
  expect(mainRemote([])).toBeUndefined()
})

test('只查推送过的分支；没推送的分支名不发出去', () => {
  const remotes = parseRemotes('origin\thttps://github.com/me/app (fetch)')
  const refs = 'refs/remotes/origin/main 1\nrefs/remotes/origin/pushed 2\n'
  const found = remoteBranches([
    tree({ path: '/main', branch: 'main', upstream: 'origin/main' }),
    tree({ path: '/1', branch: 'pushed' }),
    tree({ path: '/2', branch: 'secret' }),
    tree({ path: '/3', branch: 'fresh', upstream: 'origin/main' }),
    tree({ path: '/4', branch: 'local', upstream: 'origin/feat/renamed' }),
    tree({ path: '/5', branch: null }),
    // 跟踪的是另一个本地分支。
    tree({ path: '/6', branch: 'child', upstream: 'private-local' }),
  ], refs, remotes, 'origin/main')
  expect([...found]).toEqual([['/1\npushed', 'pushed'], ['/4\nlocal', 'feat/renamed']])
})

test('分支名当作变量传，不会混进查询语句', () => {
  const args = askArgs({ name: 'origin', host: 'github.com', owner: 'me', repo: 'app' }, ['a"){evil', '@file'])
  expect(args.find(one => one.startsWith('query='))?.includes('evil')).toBe(false)
  expect(args.includes('b0=a"){evil')).toBe(true)
  // -F 会把 @ 开头的值当成文件去读，必须用 -f。
  expect(args.includes('-F')).toBe(false)
})

test('回答：只认自己的同名分支，还开着的优先', () => {
  const found = parseAnswer(answer(
    raw({ number: 9, headRepositoryOwner: { login: 'stranger' } }), raw({ number: 8, state: 'MERGED' }), raw(),
  ), ['x'], ['me'])
  expect(found.byBranch.x?.number).toBe(6)
  expect(found.byBranch.x?.checks).toBe('wait')
  expect(parseAnswer(answer(raw({ headRepositoryOwner: null })), ['x'], ['me']).byBranch).toEqual({})
  expect(parseAnswer(answer(raw({ commits: { nodes: [{ commit: { statusCheckRollup: null } }] } })), ['x'], ['me'])
    .byBranch.x?.checks).toBe(null)
})

test('同名分支太多时认得出没看全，再多看一些', () => {
  const others = Array.from({ length: FEW }, () => raw({ headRepositoryOwner: { login: 'stranger' } }))
  expect(parseAnswer(answer(...others), ['x'], ['me']).unsure).toEqual(['x'])
  expect(parseAnswer(answer(...others.slice(1), raw()), ['x'], ['me']).unsure).toEqual([])
  expect(parseAnswer(answer(...others.slice(1), raw({ state: 'CLOSED' })), ['x'], ['me']).unsure).toEqual(['x'])
  expect(parseAnswer(answer(...others), ['x'], ['me'], MANY).unsure).toEqual([])
  const args = askArgs({ name: 'origin', host: 'github.com', owner: 'me', repo: 'app' }, ['x'], MANY)
  expect(args.find(one => one.startsWith('query='))).toContain('first:100')
})

test('面板：自己的 PR 被别人的同名分支挤到后面时，会再查一次找出来', async ($, on) => {
  engine(on, true)
  const others = Array.from({ length: FEW }, () => raw({ number: 99, headRepositoryOwner: { login: 'stranger' } }))
  gh.answer = argv => ({
    exitCode: 0, stderr: '', stdout: answer(...others, ...(argv.some(one => one.includes('first:100')) ? [raw()] : [])),
  })
  await $.session.start(start)
  await settle()
  const ui = await $.ui.mount({ ...pane('dock'), surface: 'desktop' }) as any
  await ui.press({ key: 'pulls-switch' })
  await settle()
  expect(await ui.find({ type: 'Text', text: /检查中/ })).toBeDefined()
  await ui.press({ key: 'pulls-switch' })
  await ui.unmount()
  gh.answer = null
})

test('终端没有小窗：面板关着就不查，打开才查', async ($, on) => {
  const seen = engine(on, true)
  const asked = () => seen.filter(one => one[0]?.endsWith('gh')).length
  gh.answer = () => ({ exitCode: 0, stderr: '', stdout: answer(raw()) })
  await $.session.start({ ...start, surface: 'terminal' })
  await settle()
  const ui = await $.ui.mount({ ...pane('dock'), surface: 'terminal' }) as any
  panes.isOpen = false
  await ui.press({ key: 'pulls-switch' })
  await settle()
  expect(asked()).toBe(0)
  panes.isOpen = true
  await ui.press({ key: 'refresh' })
  await settle()
  expect(asked()).toBe(1)
  await ui.press({ key: 'pulls-switch' })
  await ui.unmount()
  gh.answer = null
})

test('刷新间隔：检查中和刚推送时勤，出错时逐次放慢，额度不足时等恢复', () => {
  const now = 10_000_000
  const base = { pulls: [pull()], failures: 0, pushedAt: 0, remaining: 4000, resetAt: now + 900_000, now }
  expect(waitFor(base)).toBe(CALM_MS)
  expect(waitFor({ ...base, pulls: [pull({ checks: 'wait' })] })).toBe(SOON_MS)
  expect(waitFor({ ...base, pulls: [pull({ checks: 'wait', state: 'merged' })] })).toBe(CALM_MS)
  expect(waitFor({ ...base, pushedAt: now - 1000 })).toBe(SOON_MS)
  expect([1, 2, 3, 9].map(failures => waitFor({ ...base, failures }))).toEqual([60_000, 120_000, 240_000, 600_000])
  expect(waitFor({ ...base, remaining: 10 })).toBe(900_000)
})

test('显示：各种状态的说法；合并后分支又有新提交就不再挂着旧 PR', () => {
  const words = (one: Pull) => pullWords(one).map(word => word.text).join(' ')
  expect(words(pull())).toBe('开放')
  expect(words(pull({ state: 'draft', checks: 'wait' }))).toBe('草稿 检查中')
  expect(words(pull({ isConflict: true, checks: 'fail', review: 'changes' }))).toBe('有冲突 检查失败 要求修改')
  expect(words(pull({ state: 'merged', checks: 'fail' }))).toBe('已合并')
  const merged = pulls(pull({ state: 'merged' }))
  expect(pullOf(merged, tree({}))?.number).toBe(6)
  expect(pullOf(merged, tree({ head: 'h2' }))).toBe(null)
  expect(pullOf(pulls(pull()), tree({ head: 'h2' }))?.number).toBe(6)
  expect(pullOf(null, tree({}))).toBe(null)
  // 同一个工作树换了分支：不能沿用上一个分支的结果。
  expect(pullOf(pulls(pull({ checks: 'pass' })), tree({ branch: 'other' }))).toBe(null)
  expect(keyOf(tree({}))).toBe('/a\nx')
})

test('活动：写出检查、审查、合并的变化；第一次查到的不算', () => {
  const diff = (before: Pulls | null, after: Pulls) => comparePulls(before, after, [tree({})], 5).map(one => one.text)
  expect(diff(null, pulls(pull()))).toEqual([])
  expect(diff(pulls(null, { at: 0 }), pulls(pull()))).toEqual([])
  expect(diff(pulls(null, { branches: {} }), pulls(pull()))).toEqual([])
  expect(diff(pulls(null), pulls(pull()))).toEqual(['PR 6 已创建'])
  expect(diff(pulls(pull({ checks: 'wait' })), pulls(pull({ checks: 'pass', review: 'approved' }))))
    .toEqual(['PR 6 检查通过', 'PR 6 已批准'])
  expect(diff(pulls(pull({ checks: 'wait' })), pulls(pull({ state: 'merged', checks: 'pass' })))).toEqual(['PR 6 已合并'])
  expect(diff(pulls(pull()), pulls(pull()))).toEqual([])
})

test('gh 的报错换成看得懂的话', () => {
  expect(explain('To get started with GitHub CLI, please run:  gh auth login')).toContain('gh auth login')
  expect(explain("Could not resolve to a Repository with the name 'a/b'.")).toContain('没有权限')
  expect(explain('dial tcp: connection refused')).toContain('连不上')
})

test('面板：默认不联网；开启后显示状态并记住，断网留着上次结果，关闭后不再查', async ($, on) => {
  const seen = engine(on, true)
  const asked = () => seen.filter(one => one[0]?.endsWith('gh')).length
  let state = 'PENDING'
  let isDown = false
  gh.answer = () => isDown ? { exitCode: 1, stdout: '', stderr: 'dial tcp: no such host' } : {
    exitCode: 0, stderr: '', stdout: answer(raw({ commits: { nodes: [{ commit: { statusCheckRollup: { state } } }] } })),
  }
  await $.session.start(start)
  await settle()
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...pane('dock'), surface }) as any
    const has = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined
    const refresh = async () => { await ui.press({ key: 'refresh' }); await settle() }
    const before = asked()
    await refresh()
    expect(asked()).toBe(before)
    expect(await has(/未开启/)).toBe(true)

    state = 'PENDING'
    await ui.press({ key: 'pulls-switch' })
    await settle()
    expect(asked()).toBe(before + 1)
    expect(await has(/检查中/)).toBe(true)
    expect(await has(/刚刚更新/)).toBe(true)
    // 没推送过的分支名不在请求里。
    expect(seen.filter(one => one[0]?.endsWith('gh')).at(-1)?.filter(one => /^b\d+=/.test(one))).toEqual(['b0=fix/歌词'])

    state = 'SUCCESS'
    await refresh()
    expect(await has(/检查通过/)).toBe(true)
    expect(await has(/PR 6 检查通过/)).toBe(true)

    isDown = true
    passTime(120_000)
    await refresh()
    expect(await has(/连不上 GitHub.*2 分钟前的结果/)).toBe(true)
    expect(await has(/检查通过/)).toBe(true)
    isDown = false

    await ui.press({ key: 'pulls-switch' })
    await settle()
    const after = asked()
    await refresh()
    expect(asked()).toBe(after)
    expect(await has(/未开启/)).toBe(true)
    await ui.unmount()
  }
  // 联网的只有 gh 的查询，没有任何会改动仓库或 PR 的命令。
  for (const argv of seen.filter(one => one[0]?.endsWith('gh'))) expect(argv.slice(1, 3)).toEqual(['api', 'graphql'])
  gh.answer = null
})

test('没装 gh 时说明原因，其余照常', async ($, on) => {
  gh.answer = null
  engine(on, true)
  await $.session.start(start)
  await settle()
  const ui = await $.ui.mount({ ...pane('dock'), surface: 'desktop' }) as any
  await ui.press({ key: 'pulls-switch' })
  await settle()
  expect(await ui.find({ type: 'Text', text: /没有找到 gh/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /冲突 1/ })).toBeDefined()
  await ui.press({ key: 'pulls-switch' })
  await ui.unmount()
  expect(remote.refs).toContain('origin/main')
})
