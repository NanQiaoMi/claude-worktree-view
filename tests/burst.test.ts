import { expect, test } from 'claude-code/testing'

import { countBurst } from '../hooks/register'
import type { Snapshot } from '../types'

const at = (added: number, removed: number, editedAt: number, head = 'a1') =>
  ({ root: 'r', base: 'main', trees: [{ path: 'p', head, added, removed, editedAt }] }) as unknown as Snapshot

test('本轮行数只算这一轮：连续修改累加，提交或停下后重新计', async () => {
  const lines = () => {
    const { added, removed } = countBurst(at(0, 0, 0), at(0, 0, 0), 0).get('p') ?? {}
    return [added, removed]
  }
  // 开始之前就有的 100 行不算
  const now = 1_000_000
  countBurst(at(100, 5, 1), at(110, 5, 2), now)
  let sum = countBurst(at(110, 5, 2), at(112, 9, 3), now + 2000)
  expect([sum.get('p')?.added, sum.get('p')?.removed]).toEqual([12, 4])
  // 没有新的修改时不变
  sum = countBurst(at(112, 9, 3), at(112, 9, 3), now + 4000)
  expect(sum.get('p')?.added).toBe(12)
  // 停下超过 45 秒后重新计
  sum = countBurst(at(112, 9, 3), at(115, 9, 4), now + 60_000)
  expect([sum.get('p')?.added, sum.get('p')?.removed]).toEqual([3, 0])
  // 提交之后清零
  sum = countBurst(at(115, 9, 4), at(0, 0, 4, 'b2'), now + 61_000)
  expect(sum.has('p')).toBe(false)
  expect(lines()).toEqual([undefined, undefined])
})
