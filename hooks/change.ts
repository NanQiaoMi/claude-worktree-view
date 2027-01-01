import type { Moves, Snapshot, Tree } from '../types'

export const NO_MOVES: Moves = { came: [], gone: [] }
/** 移除的一行播放多久后收掉；要比 shift.tsx 里的时长略长一点 */
const GONE_MS = 1100
/** 新增的一行依次：文字淡入完、枝条长完、「新建」两个字消失 */
const CAME_MS = [1100, 2000, 6000] as const
/** 每到这些间隔重新看一次该收掉什么 */
export const MOVE_WAITS = [1100, 900, 4000] as const

/** 比较前后两次读数，记下刚新增和刚移除的工作树；换了仓库不算。 */
export function noteMoves(moves: Moves, before: Snapshot, after: Snapshot, now: number): Moves {
  if (before.root !== after.root) return NO_MOVES
  const has = (list: readonly Tree[], path: string) => list.some(one => one.path === path)
  const came = after.trees.filter(one => !has(before.trees, one.path))
    .map(one => ({ path: one.path, at: now, step: 0 }))
  const gone = before.trees.flatMap(tree => has(after.trees, tree.path) ? [] : [{
    tree: { ...tree, isCurrent: false }, at: now,
  }])
  if (came.length + gone.length === 0) return moves
  return {
    came: [...moves.came.filter(one => has(after.trees, one.path)), ...came],
    gone: [...moves.gone.filter(one => !has(after.trees, one.tree.path)), ...gone],
  }
}

/** 按过去的时间推进到下一步，播完的去掉；没有变化时返回原来那一份。 */
export function advanceMoves(moves: Moves, now: number): Moves {
  const came = moves.came.map(one => ({ ...one, step: CAME_MS.filter(ms => now - one.at >= ms).length }))
    .filter(one => one.step < CAME_MS.length)
  const gone = moves.gone.filter(one => now - one.at < GONE_MS)
  const isSame = gone.length === moves.gone.length && came.length === moves.came.length
    && came.every((one, at) => one.step === moves.came[at]?.step)
  return isSame ? moves : { came, gone }
}
