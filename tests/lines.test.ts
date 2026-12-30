import { expect, test } from 'claude-code/testing'
import { parseFiles, readManyFiles } from '../hooks/graph'
import { linesSvg, sumLines } from '../hooks/reel'
import type { CommitFile } from '../types'

const Z = '\0'
const RAW = [
  '\n:100644 100644 a b M', 'src/a.ts', ':100644 100644 a b R090', '旧.md', '新 说明.md',
  ':000000 100644 0 b A', 'icon.png', ':100644 000000 a 0 D', 'b.ts',
]
const COUNTS = ['12\t3\tsrc/a.ts', '0\t0\t', '旧.md', '新 说明.md', '-\t-\ticon.png', '0\t7\tb.ts', '']

test('改动文件配上各自的行数：重命名取新路径，二进制不当成 0', () => {
  expect(parseFiles([...RAW, ...COUNTS].join(Z))).toEqual([
    { code: 'M', path: 'src/a.ts', lines: [12, 3] },
    { code: 'R', path: '新 说明.md', lines: [0, 0] },
    { code: 'A', path: 'icon.png', lines: 'binary' },
    { code: 'D', path: 'b.ts', lines: [0, 7] },
  ])
  // 只读清单时行数是「没有读到」。
  expect(parseFiles([...RAW, ''].join(Z)).map(one => one.lines)).toEqual([null, null, null, null])
  expect(parseFiles('')).toEqual([])
})

test('输出被截断时，最后一条不完整的提交当作没有读到', async () => {
  const stdout = `\x1eaa\x1f${Z}${[...RAW, ...COUNTS].join(Z)}\x1ebb\x1f${Z}${RAW.slice(0, 2).join(Z)}`
  const ask = (isStdoutTruncated: boolean) =>
    readManyFiles(async () => ({ exitCode: 0, stdout, stderr: '', isStdoutTruncated }), 'D:/a', ['aa', 'bb'])
  expect([...(await ask(true)).keys()]).toEqual(['aa'])
  expect([...(await ask(false)).keys()]).toEqual(['aa', 'bb'])
})

test('合计：缺一个文件的行数就不写，二进制单独计数', () => {
  const file = (lines: CommitFile['lines']): CommitFile => ({ code: 'M', path: 'x', lines })
  expect(sumLines([file([2, 1]), file([3, 0]), file('binary')])).toEqual({ added: 5, removed: 1, binary: 1 })
  expect(sumLines([file('binary')])).toEqual({ added: 0, removed: 0, binary: 1 })
  expect(sumLines([file([2, 1]), file(null)])).toBe(null)
  expect(sumLines([])).toBe(null)
})

test('增删条形图：按剩余高度换画法，不超出范围', () => {
  const widths = (svg: string) => [...svg.matchAll(/class="[uw] [AD]"[^>]* width="(\d+)"/g)].map(one => Number(one[1]))
  // 地方够：分两行，长的一边画满，短的按比例。
  expect(widths(linesSvg(100, 25, 400, 60, 80))).toEqual([314, 79])
  // 只改几行时不画满。
  expect(widths(linesSvg(1, 0, 400, 60, 80))).toEqual([16])
  // 地方小：并成一条，合起来正好是全宽；再少的一边也看得见。
  expect(widths(linesSvg(3, 1, 400, 60, 30))).toEqual([299, 99])
  expect(widths(linesSvg(99999, 1, 400, 60, 30))).toEqual([394, 4])
  expect(widths(linesSvg(0, 8, 400, 60, 30))).toEqual([400])
  // 文件清单占满，或者没有行数时不画。
  expect(linesSvg(3, 1, 400, 60, 20)).toBe('')
  expect(linesSvg(0, 0, 400, 60, 80)).toBe('')
})
