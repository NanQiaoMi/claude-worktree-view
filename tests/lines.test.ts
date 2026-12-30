import { expect, test } from 'claude-code/testing'
import { parseFiles, readManyFiles } from '../hooks/graph'
import { paceOf } from '../hooks/overview'
import { linesSvg, sharesSvg, sumLines } from '../hooks/reel'
import { meterSvg } from '../hooks/trim'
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

test('文件比例条：以改得最多的文件为准，很少的也看得见，二进制不画', () => {
  const svg = sharesSvg([[30, 10], [1, 0], 'binary', [0, 20], null, [0, 0], [500, 1]], 501, 100, 40)
  const drawn = (code: string) => new RegExp(`class="${code}" d="([^"]*)"`).exec(svg)?.[1]
  expect(drawn('A')).toBe('M100 58h2M100 78h2M100 178h39')
  expect(drawn('D')).toBe('M102 58h1M100 118h2M139 178h1')
  expect(sharesSvg(['binary', null], 1, 100, 40)).toBe('')
})

test('提交密度：密的时段高，疏的时段低，太少时不画', () => {
  const day = 86_400_000
  // 最近 40 条挤在两天里，更早 40 条每十天一条。
  const times = [...Array.from({ length: 40 }, (_, at) => 1000 * day - at * day / 20),
    ...Array.from({ length: 40 }, (_, at) => 990 * day - at * 10 * day)]
  const pace = paceOf(times)
  expect(pace.length).toBe(40)
  expect(Math.max(...pace)).toBe(1)
  expect(Math.min(...pace.slice(0, 15))).toBeGreaterThan(Math.max(...pace.slice(25)))
  expect(pace.every(one => one > 0 && one <= 1)).toBe(true)
  // 全部同一时刻时是平的，不会算出 NaN。
  expect(new Set(paceOf(Array.from({ length: 20 }, () => 5)))).toEqual(new Set([1]))
  expect(paceOf([3, 2, 1])).toEqual([])
})

test('进度条从旧长度滑到新长度，减到 0 时收起', () => {
  const starts = (svg: string) => [...svg.matchAll(/--w:([\d.]+)px/g)].map(one => Number(one[1]))
  expect(starts(meterSvg({ behind: 50, ahead: 100 }))).toEqual([0, 0])
  expect(starts(meterSvg({ behind: 50, ahead: 100 }, { behind: 50, ahead: 50 }))).toEqual([20.8, 20.8])
  const gone = meterSvg({ behind: 0, ahead: 100 }, { behind: 50, ahead: 100 })
  expect(gone).toContain('width="0.0"')
  expect(/NaN|Infinity/.test(gone)).toBe(false)
  expect(meterSvg({ behind: 0, ahead: 0 })).not.toContain('style="')
})
