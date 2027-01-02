import type { Tree } from '../types'
import { TINTS } from './graph'
import type { Progress } from './vine'

export const isTrunk = (tree: Tree, base: string | null) => base !== null && tree.branch !== null
  && (tree.branch === base || base.endsWith(`/${tree.branch}`))

/** 主分支所在的工作树；base 是 null 时以主目录为准。 */
function trunkOf(trees: readonly Tree[], base: string | null): Tree | null {
  return trees.find(one => isTrunk(one, base))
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

export type StepOf = (tree: Tree) => Progress | null

/** 卡在哪里；没有卡住时为 null */
function stuckOn(tree: Tree, progress: Progress | null): string | null {
  if (tree.counts.conflict > 0) return '有冲突'
  const bad = progress?.tone === 'bad' ? progress.stages.find(one => one.state === 'bad') : undefined
  return bad === undefined ? null : bad.name === '检查' ? '检查失败' : bad.note
}

/** 主分支没有推送进度，只说和远程差多少；最后一次拉取之后远程的变化看不到 */
export function trunkText(tree: Tree): string {
  if (tree.upstream === null) return ''
  if (tree.toPush === null || tree.toPull === null) return `${tree.upstream} 已不存在`
  return [
    tree.toPush > 0 ? `${tree.toPush} 个提交待推送` : '', tree.toPull > 0 ? `${tree.toPull} 个提交待拉取` : '',
  ].filter(Boolean).join(' · ') || `已与 ${tree.upstream} 同步`
}

/** 圆点：红色是卡住或出错，黄色是有改动或还没推送，绿色是没事 */
export function lightOf(tree: Tree, progress: Progress | null, base: string | null): 'error' | 'warning' | 'success' {
  if (tree.isMissing || tree.problem !== null || stuckOn(tree, progress) !== null) return 'error'
  const isWaiting = isTrunk(tree, base) ? (tree.toPush ?? 0) > 0
    : progress?.at === 1 && progress.stages[1]?.state === 'now'
  return tree.branch === null || tree.total > 0 || isWaiting ? 'warning' : 'success'
}

/**
 * 面板突出显示哪一个，其余收成一行。
 * 会话就在其中时是它；看别的仓库时没有「当前」，就选最值得看的，主分支排在最后。
 */
export function splitTrees(
  trees: readonly Tree[], base: string | null, isLive: (tree: Tree) => boolean, stepOf: StepOf = () => null,
): { focus: Tree | null; others: Tree[] } {
  const trunk = trunkOf(trees, base)
  const order = [...trees].sort(byNeed(isLive))
  const focus = trees.find(one => one.isCurrent) ?? order.find(one => one !== trunk && !one.isMissing) ?? order[0] ?? null
  // 卡住的排最前，已经合并又没有新改动的排最后；同一档里保持原来的顺序。
  const rank = (tree: Tree) => stuckOn(tree, stepOf(tree)) !== null ? 0
    : stepOf(tree)?.tone === 'done' && tree.total === 0 && !isLive(tree) ? 2 : 1
  return { focus, others: order.filter(one => one !== focus).sort((a, b) => rank(a) - rank(b)) }
}

/** 其他分支收起时的那一行字：卡住的和可以合并的写在前面，太长时先省略后面的。 */
export function othersText(
  others: readonly Tree[], isLive: (tree: Tree) => boolean, stepOf: StepOf = () => null,
): string {
  const urgent = new Map<string, number>()
  const add = (text: string | null) => { if (text !== null) urgent.set(text, (urgent.get(text) ?? 0) + 1) }
  for (const one of others) add(stuckOn(one, stepOf(one)))
  for (const one of others) if (stuckOn(one, stepOf(one)) === null && stepOf(one)?.text === '可以合并') add('可以合并')
  const live = others.filter(isLive).length
  const dirty = others.filter(one => one.total > 0).length
  return [`其他 ${others.length} 个分支`, ...[...urgent].map(([text, count]) => `${count} 个${text}`), dirty > 0 ? `${dirty} 个有改动` : '', live > 0 ? `${live} 个正在修改` : '']
    .filter(Boolean).join(' · ')
}

/** 叶片数随未提交的文件数缓慢增加：1、2 到 4、5 到 12、更多。 */
export const leavesOf = (total: number) =>
  total === 0 ? 0 : total < 2 ? 1 : total < 5 ? 2 : total < 13 ? 3 : 4
