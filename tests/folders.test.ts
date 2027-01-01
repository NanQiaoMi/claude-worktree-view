import { expect, test } from 'claude-code/testing'

import { collect, compareSnapshots, MAX_FOLDERS, newestInFolders } from '../hooks/git'
import type { Times } from '../hooks/git'

const Z = '\0'
const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' })

/** 按「完整路径 → 修改时间」假装一块硬盘，并记下读过哪些文件夹。 */
function disk(files: Record<string, number>) {
  const read: string[] = []
  const times: Times = {
    file: async path => files[path] ?? 0,
    folder: async path => {
      const folder = path.endsWith('/') ? path : `${path}/`
      read.push(folder)
      return Object.entries(files)
        .filter(([one]) => one.startsWith(folder) && !one.slice(folder.length).includes('/'))
        .map(([one, at]) => ({ name: one.slice(folder.length), at }))
    },
  }
  return { times, read }
}

test('未跟踪文件夹：各级子文件夹里最近改的文件都算，被忽略的不算', async () => {
  const { times, read } = disk({
    '/r/新 目录/a.ts': 10, '/r/新 目录/x/y/深.ts': 30, '/r/新 目录/x/y/忽略.log': 99,
    '/r/src/新模块/b.ts': 20, '/r/top.ts': 50,
  })
  const run = async () => ok(['top.ts', '新 目录/a.ts', '新 目录/x/y/深.ts', 'src/新模块/b.ts', ''].join(Z))
  const found = await newestInFolders(run, times, '/r', ['新 目录/', 'src/新模块/'])
  expect(found.get('新 目录/')).toEqual({ path: '新 目录/x/y/深.ts', at: 30 })
  expect(found.get('src/新模块/')).toEqual({ path: 'src/新模块/b.ts', at: 20 })
  // 顶层文件另有自己的一条，不为它去读整个根目录。
  expect(read.includes('/r/')).toBe(false)
})

test('没有未跟踪文件夹时不多跑命令；git 没读成时退回只看第一层', async () => {
  let runs = 0
  const fail = async () => { runs += 1; return { exitCode: 1, stdout: '', stderr: 'x' } }
  const { times } = disk({ '/r/new/a.ts': 10, '/r/new/deep/b.ts': 30 })
  expect((await newestInFolders(fail, times, '/r', [])).size).toBe(0)
  expect(runs).toBe(0)
  expect((await newestInFolders(fail, times, '/r', ['new/'])).get('new/')).toEqual({ path: 'new/', at: 10 })
})

test('文件夹太多时有上限，先保证浅的', async () => {
  const names = Array.from({ length: MAX_FOLDERS + 50 }, (_, i) => `new/a/b/${i}/f.ts`)
  const { times, read } = disk({ '/r/new/z.ts': 5 })
  const found = await newestInFolders(async () => ok([...names, 'new/z.ts', ''].join(Z)), times, '/r', ['new/'])
  expect(read.length).toBe(MAX_FOLDERS)
  expect(found.get('new/')).toEqual({ path: 'new/z.ts', at: 5 })
})

test('输出被截断时，最后一条不完整的路径不用；macOS 拆开的重音符号也认得', async () => {
  const { times } = disk({ '/r/new/cafe\u0301.ts': 10, '/r/new/cut': 30 })
  const found = await newestInFolders(async () => ok(['new/caf\u00e9.ts', 'new/cut'].join(Z)), times, '/r', ['new/'])
  expect(found.get('new/')).toEqual({ path: 'new/caf\u00e9.ts', at: 10 })
})

test('修改时间相同时，不管哪个文件夹先读完都选同一个', async () => {
  const { times } = disk({ '/r/new/a/1.ts': 10, '/r/new/b/2.ts': 10 })
  const pick = async (slow: string) => {
    const late: Times = {
      ...times,
      folder: async path => {
        if (path.includes(slow)) for (let i = 0; i < 50; i += 1) await Promise.resolve()
        return times.folder(path)
      },
    }
    const run = async () => ok(['new/a/1.ts', 'new/b/2.ts', ''].join(Z))
    return (await newestInFolders(run, late, '/r', ['new/'])).get('new/')?.path
  }
  expect(await pick('/a')).toBe('new/a/1.ts')
  expect(await pick('/b')).toBe('new/a/1.ts')
})

test('改深层的新文件会点亮工作树，活动里写出具体文件；嵌套的工作树不算', async () => {
  const files: Record<string, number> = { '/r/new/a/b.ts': 1000, '/r/trees/two/c.ts': 9000 }
  const { times } = disk(files)
  const run = async (argv: readonly string[]) => {
    const line = argv.slice(4).join(' ')
    if (line.startsWith('worktree list')) {
      return ok(['worktree /r', 'HEAD a1', 'branch refs/heads/main', '',
        'worktree /r/trees/two', 'HEAD a1', 'branch refs/heads/two', '', ''].join(Z))
    }
    if (line.startsWith('status')) return ok(argv[3] === '/r' ? `? new/${Z}? trees/${Z}` : '')
    if (line.startsWith('ls-files')) return ok(`new/a/b.ts${Z}trees/two/${Z}`)
    return ok('')
  }
  const look = async () => {
    const found = await collect(run, times, new Map(), '/r', '/r')
    if ('error' in found) throw new Error(found.error)
    return found.snapshot
  }
  const before = await look()
  files['/r/new/a/b.ts'] = 2000
  const after = await look()
  expect(after.trees[0]?.editedFile).toBe('new/a/b.ts')
  expect(after.trees[0]?.editedAt).toBe(2000)
  // 条目数仍与 git status 一致。
  expect(after.trees[0]?.total).toBe(2)
  expect(after.trees[0]?.changes[0]).toEqual({ kind: 'untracked', code: '?', path: 'new/', at: 2000 })
  expect(compareSnapshots(before, after, 3000).map(one => one.text)).toEqual(['new/a/b.ts'])
})
