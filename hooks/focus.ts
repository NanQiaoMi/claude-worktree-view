import type { Tree } from '../types'
import { TINTS } from './graph'

/** 主分支所在的工作树；base 是 null 时以主目录为准。 */
function trunkOf(trees: readonly Tree[], base: string | null): Tree | null {
  return trees.find(one => base !== null && one.branch !== null
    && (one.branch === base || base.endsWith(`/${one.branch}`)))
    ?? (base === null ? trees[0] : undefined) ?? null
}

/** 每个工作树的颜色：主分支是橙色，其余依次轮换。 */
export function tintsOf(trees: readonly Tree[], base: string | null): Map<string, number> {
  const trunk = trunkOf(trees, base)
  let at = 0
  return new Map(trees.map(one => [one.path, one === trunk ? 0 : 1 + (at++ % (TINTS.length - 1))]))
}

/** 越靠前越值得看：正在改的、有改动的、最近提交的。 */
const byNeed = (isLive: (tree: Tree) => boolean) => (a: Tree, b: Tree) =>
  Number(isLive(b)) - Number(isLive(a)) || Number(b.total > 0) - Number(a.total > 0)
  || b.committedAt - a.committedAt || a.path.localeCompare(b.path)

/**
 * 面板突出显示哪一个，其余收成一行。
 * 会话就在其中时是它；看别的仓库时没有「当前」，就选最值得看的，主分支排在最后。
 */
export function splitTrees(
  trees: readonly Tree[], base: string | null, isLive: (tree: Tree) => boolean,
): { focus: Tree | null; others: Tree[] } {
  const trunk = trunkOf(trees, base)
  const order = [...trees].sort(byNeed(isLive))
  const focus = trees.find(one => one.isCurrent) ?? order.find(one => one !== trunk && !one.isMissing) ?? order[0] ?? null
  return { focus, others: order.filter(one => one !== focus) }
}

/** 其他分支收起时的那一行字。 */
export function othersText(others: readonly Tree[], isLive: (tree: Tree) => boolean): string {
  const live = others.filter(isLive).length
  const dirty = others.filter(one => one.total > 0).length
  return [`其他 ${others.length} 个分支`, dirty > 0 ? `${dirty} 个有改动` : '', live > 0 ? `${live} 个正在修改` : '']
    .filter(Boolean).join(' · ')
}

/** 叶片数随未提交的文件数缓慢增加：1、2 到 4、5 到 12、更多。 */
export const leavesOf = (total: number) =>
  total === 0 ? 0 : total < 2 ? 1 : total < 5 ? 2 : total < 13 ? 3 : 4
