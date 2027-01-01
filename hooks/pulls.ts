import type { Activity, Pull, Pulls, Tree } from '../types'
import { git, labelOf } from './git'
import type { Run } from './git'

/** 检查正在跑、刚推送过时查得勤一些，平时一分钟一次 */
export const SOON_MS = 15_000
export const CALM_MS = 60_000
/** 推送后检查要过一会儿才出现，这段时间里都查得勤 */
const PUSHED_MS = 180_000
const MAX_WAIT_MS = 600_000
/** 每小时的额度剩这么多时先停下，留给用户自己的 gh 命令 */
const LOW_QUOTA = 200
const MAX_BRANCHES = 30
/** 同名分支的 PR 先看最新几个；里面没有自己的，再多看一些 */
export const FEW = 5
export const MANY = 100

/** 结果按「工作树 + 分支」记：同一个工作树换了分支，就不会沿用上一个分支的 PR。 */
export const keyOf = (tree: Tree) => `${tree.path}\n${tree.branch ?? ''}`

export type Remote = { name: string; host: string; owner: string; repo: string }

/** 认得 https、ssh 和 git@ 三种写法；本地路径等不是网址的忽略。 */
export function parseRemotes(text: string): Remote[] {
  const found: Remote[] = []
  for (const line of text.split('\n')) {
    const [name, url] = line.replace(/ \((fetch|push)\)$/, '').split('\t')
    if (name === undefined || url === undefined || found.some(one => one.name === name)) continue
    const parts = /^(?:(?:https?|ssh|git):\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/|[^@/:]+@([^/:]+):)([^/]+)\/([^/]+?)(?:\.git)?\/?$/
      .exec(url.trim())
    const host = (parts?.[1] ?? parts?.[2])?.toLowerCase().replace(/^ssh\.github\.com$/, 'github.com')
    const [owner, repo] = [parts?.[3], parts?.[4]]
    if (host !== undefined && owner !== undefined && repo !== undefined) found.push({ name, host, owner, repo })
  }
  return found
}

/** PR 开在上游仓库里：有 upstream 就用它，否则用 origin。 */
export const mainRemote = (remotes: readonly Remote[]): Remote | undefined =>
  remotes.find(one => one.name === 'upstream') ?? remotes.find(one => one.name === 'origin') ?? remotes[0]

/**
 * 每个工作树的分支在 GitHub 上叫什么，键见 keyOf。
 * 只认推送过的分支：没推送的分支名不发出去，也不会有 PR。
 */
export function remoteBranches(
  trees: readonly Tree[], refs: string, remotes: readonly Remote[], base: string | null,
): Map<string, string> {
  const pushed = new Set(refs.split('\n').map(line => line.split(' ')[0] ?? ''))
  const plain = (name: string) => {
    const remote = remotes.find(one => name.startsWith(`${one.name}/`))
    return remote === undefined ? name : name.slice(remote.name.length + 1)
  }
  const main = base === null ? null : plain(base)
  const found = new Map<string, string>()
  for (const tree of trees) {
    if (tree.branch === null || tree.branch === main) continue
    const hasSame = remotes.some(one => pushed.has(`refs/remotes/${one.name}/${tree.branch}`))
    // 从主分支切出来的新分支常常跟踪着主分支，那不是它自己的远程分支。
    // 也可能跟踪着另一个本地分支，那个名字没公开过，不能发出去。
    // 远程分支合并后常被清理掉，所以只看是不是某个远程的，不要求它还在。
    const isRemote = tree.upstream !== null && remotes.some(one => tree.upstream?.startsWith(`${one.name}/`))
    const tracked = tree.upstream === null || !isRemote ? null : plain(tree.upstream)
    const name = hasSame ? tree.branch : tracked === main ? null : tracked
    if (name !== null && found.size < MAX_BRANCHES) found.set(keyOf(tree), name)
  }
  return found
}

const FIELDS = 'number title url state isDraft mergeable reviewDecision headRefOid headRepositoryOwner{login} commits(last:1){nodes{commit{statusCheckRollup{state}}}}'

/** 分支名走变量传入，不拼进查询语句。 */
export function askArgs(remote: Remote, branches: readonly string[], most = FEW): string[] {
  const names = branches.map((_, i) => `$b${i}:String!`).join(',')
  const parts = branches.map((_, i) =>
    `b${i}:pullRequests(headRefName:$b${i},first:${most},orderBy:{field:CREATED_AT,direction:DESC}){nodes{${FIELDS}}}`).join(' ')
  return [
    'api', 'graphql', '--hostname', remote.host,
    '-f', `query=query($owner:String!,$repo:String!,${names}){repository(owner:$owner,name:$repo){${parts}} rateLimit{remaining resetAt}}`,
    '-f', `owner=${remote.owner}`, '-f', `repo=${remote.repo}`,
    ...branches.flatMap((one, i) => ['-f', `b${i}=${one}`]),
  ]
}

const CHECKS: Record<string, Pull['checks']> = {
  SUCCESS: 'pass', FAILURE: 'fail', ERROR: 'fail', PENDING: 'wait', EXPECTED: 'wait',
}
const REVIEWS: Record<string, Pull['review']> = {
  APPROVED: 'approved', CHANGES_REQUESTED: 'changes', REVIEW_REQUIRED: 'required',
}

function readPull(raw: any): Pull {
  return {
    number: Number(raw.number), title: String(raw.title), url: String(raw.url),
    state: raw.state === 'MERGED' ? 'merged' : raw.state === 'CLOSED' ? 'closed' : raw.isDraft ? 'draft' : 'open',
    checks: CHECKS[raw.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state] ?? null,
    review: REVIEWS[raw.reviewDecision] ?? null,
    isConflict: raw.mergeable === 'CONFLICTING', isSettling: raw.mergeable === 'UNKNOWN' && raw.state === 'OPEN',
    head: String(raw.headRefOid),
  }
}

/** 别人的 fork 里可能有同名分支，只认本仓库各个远程的主人。还开着的优先，其次最新的。 */
export function parseAnswer(text: string, branches: readonly string[], owners: readonly string[], most = FEW) {
  const { data } = JSON.parse(text)
  const byBranch: Record<string, Pull> = {}
  /** 列满了却没有自己还开着的 PR：可能被别人的同名分支挤到后面去了 */
  const unsure: string[] = []
  const mine = new Set(owners.map(one => one.toLowerCase()))
  branches.forEach((branch, i) => {
    const listed: any[] = data.repository[`b${i}`]?.nodes ?? []
    const all = listed.filter((one: any) => mine.has(String(one.headRepositoryOwner?.login).toLowerCase()))
    const best = all.find(one => one.state === 'OPEN') ?? all[0]
    if (listed.length >= most && best?.state !== 'OPEN') unsure.push(branch)
    if (best !== undefined) byBranch[branch] = readPull(best)
  })
  return {
    byBranch, unsure, remaining: Number(data.rateLimit?.remaining ?? LOW_QUOTA + 1),
    resetAt: Date.parse(data.rateLimit?.resetAt ?? '') || 0,
  }
}

/** 把 gh 的报错换成看得懂、知道该做什么的一句话。 */
export function explain(stderr: string): string {
  if (/gh auth login|HTTP 401|Bad credentials/i.test(stderr)) return 'gh 还没登录：在终端运行 gh auth login'
  if (/Could not resolve to a Repository/i.test(stderr)) return '找不到这个 GitHub 仓库，或当前账号没有权限'
  if (/rate limit/i.test(stderr)) return 'GitHub 查询额度用完了，稍后自动重试'
  return '连不上 GitHub，稍后自动重试'
}

/** 下一次隔多久查：出错时逐次加倍，额度不足时等它恢复。 */
export function waitFor(
  { pulls, failures, pushedAt, remaining, resetAt, now }: {
    pulls: readonly Pull[]; failures: number; pushedAt: number; remaining: number; resetAt: number; now: number
  },
): number {
  if (failures > 0) return Math.min(MAX_WAIT_MS, CALM_MS * 2 ** (failures - 1))
  if (remaining < LOW_QUOTA) return Math.max(CALM_MS, resetAt - now)
  const isBusy = now - pushedAt < PUSHED_MS
    || pulls.some(one => (one.state === 'open' || one.state === 'draft') && (one.checks === 'wait' || one.isSettling))
  return isBusy ? SOON_MS : CALM_MS
}

/** 仓库的远程地址和已推送的分支；后者一变就是刚推送或拉取过。 */
export async function readPushed(run: Run, root: string): Promise<{ remotes: Remote[]; refs: string }> {
  const [listed, refs] = await Promise.all([
    run(git(root, 'remote', '-v')),
    run(git(root, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/remotes')),
  ])
  return { remotes: parseRemotes(listed.stdout), refs: refs.stdout }
}

/** 这个工作树该显示哪个 PR。已经结束的只在分支还停在那个提交时显示，免得旧 PR 一直挂着。 */
export function pullOf(pulls: Pulls | null, tree: Tree): Pull | null {
  const pull = pulls?.byBranch[pulls.branches[keyOf(tree)] ?? '']
  if (pull === undefined || tree.branch === null) return null
  const isOver = pull.state === 'merged' || pull.state === 'closed'
  return isOver && pull.head !== tree.head ? null : pull
}

type Tone = 'success' | 'warning' | 'error' | 'claude' | 'inactive'
/** 依次是：状态、冲突、检查、审查。已经结束的只剩状态。 */
export function pullWords(pull: Pull): { text: string; tone: Tone }[] {
  if (pull.state === 'merged') return [{ text: '已合并', tone: 'claude' }]
  if (pull.state === 'closed') return [{ text: '已关闭', tone: 'inactive' }]
  const words: { text: string; tone: Tone }[] = []
  if (pull.state === 'draft') words.push({ text: '草稿', tone: 'inactive' })
  if (pull.isConflict) words.push({ text: '有冲突', tone: 'error' })
  if (pull.checks === 'pass') words.push({ text: '检查通过', tone: 'success' })
  if (pull.checks === 'fail') words.push({ text: '检查失败', tone: 'error' })
  if (pull.checks === 'wait') words.push({ text: '检查中', tone: 'warning' })
  if (pull.review === 'approved') words.push({ text: '已批准', tone: 'success' })
  if (pull.review === 'changes') words.push({ text: '要求修改', tone: 'error' })
  if (pull.review === 'required') words.push({ text: '待审查', tone: 'inactive' })
  return words.length > 0 ? words : [{ text: '开放', tone: 'success' }]
}

/** 比较前后两次查询，得出 PR 发生了什么。第一次查到的不算变化。 */
export function comparePulls(before: Pulls | null, after: Pulls, trees: readonly Tree[], now: number): Activity[] {
  if (before === null || before.root !== after.root || before.at === 0) return []
  const found: Activity[] = []
  for (const tree of trees) {
    const branch = after.branches[keyOf(tree)]
    const pull = branch === undefined ? undefined : after.byBranch[branch]
    if (branch === undefined || pull === undefined) continue
    // 这个分支上次还没查过时，不知道它是不是新的。
    if (before.branches[keyOf(tree)] !== branch) continue
    const was = before.byBranch[branch]
    const add = (text: string) =>
      found.push({ at: now, kind: 'pull', tree: tree.path, branch: labelOf(tree), text: `PR ${pull.number} ${text}` })
    if (was === undefined || was.number !== pull.number) {
      if (pull.state === 'open' || pull.state === 'draft') add('已创建')
      continue
    }
    if (was.state !== pull.state) {
      add(pull.state === 'merged' ? '已合并' : pull.state === 'closed' ? '已关闭'
        : pull.state === 'draft' ? '转为草稿' : was.state === 'closed' ? '重新打开' : '可以审查了')
    }
    if (pull.state === 'merged' || pull.state === 'closed') continue
    if (was.checks !== pull.checks && pull.checks === 'pass') add('检查通过')
    if (was.checks !== pull.checks && pull.checks === 'fail') add('检查失败')
    if (was.review !== pull.review && pull.review === 'approved') add('已批准')
    if (was.review !== pull.review && pull.review === 'changes') add('要求修改')
    if (!was.isConflict && pull.isConflict) add('出现冲突')
  }
  return found
}
