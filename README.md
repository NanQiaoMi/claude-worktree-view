# worktree-view

在 Claude Code 对话旁，实时看清每个 git 工作树的状态：谁有改动、谁领先、此刻正在改哪个文件。

*A read-only Claude Code plugin that shows your git worktrees, commit graph and live edits beside the chat. The interface is in Chinese.*

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/preview-dark.png">
  <img src="docs/preview-light.png" alt="左：工作树页，三个分支从主分支长出，其中两个正在修改。右：提交图页，上方是整个历史的缩略图，下方是选中提交改动的文件。">
</picture>

<sub>预览图用虚构的示例仓库绘制，修改状态为模拟；字体和按钮与实际应用略有差别。</sub>

## 安装

在终端里的 Claude Code 输入：

```
/plugin install worktree-view --marketplace NanQiaoMi/claude-worktree-view
```

询问是否添加来源时输入 `y`，再选择安装范围。也可以在命令行里直接运行：

```
claude plugin install worktree-view --marketplace NanQiaoMi/claude-worktree-view
```

桌面应用：点输入框旁的「+」→ Plugins → Add marketplace，填 `NanQiaoMi/claude-worktree-view`，再点 Add plugin。

**需要**：Git 2.36 或更新版本，以及支持界面插件（hooks module）的 Claude Code。本插件在 2.1.358 上开发和测试，更早的版本没有试过。

## 使用

在 git 仓库里打开会话就会自动显示：桌面应用右下角浮着一张小窗，终端里显示在侧栏。

| 想做什么 | 怎么做 |
| --- | --- |
| 打开完整面板 | 桌面应用：点小窗上的「展开」，或输入框上方的「大面板」；终端：输入 `/worktrees` |
| 直接看提交图 | `/worktrees 提交图` |
| 看另一个仓库 | `/worktrees D:\某个仓库` |
| 收起小窗 | 点小窗上的「收起」 |
| 恢复小窗 | 点输入框上方的「显示小窗」，或输入 `/worktrees` |

会话不在仓库里时，会显示你用过的仓库中工作树最多的一个。

## 能看到什么

### 工作树

- **枝干**：左侧是主分支，其他分支错开生长；从另一个工作树继续开发的分支会再错开一级。
- **每个分支**：最近提交，暂存、修改、新增、冲突的文件数，增删行数，以及相对主分支领先、落后多少个提交。
- **图形含义**：圆珠是领先的提交，叶片是未提交的改动，虚线表示还没有自己的提交。
- **新建和移除**：桌面应用里，新工作树的枝条从主干长出并短暂标注「新建」；移除的先标注「已移除」，枝条缩回后再收起。
- **最近活动**：修改、提交、切换分支、新建和移除工作树。

### GitHub PR 状态（默认关闭）

在工作树页下方点「开启」，每个推送过的分支会显示它的 PR：

- 编号（点开是网页）、草稿或已合并等状态、检查结果、审查结论、有没有冲突；小窗里显示最要紧的一项。
- 检查通过或失败、批准、合并等变化会写进「最近活动」。
- 检查正在跑或刚推送过时约每 15 秒查一次，平时每分钟一次；面板和小窗都收起时不查。
- 查不到时留着上次的结果，并写明原因和时间。

**需要**安装 [GitHub CLI](https://cli.github.com)，并用 `gh auth login` 登录。选择会记住，随时可以点「关闭」。

### 正在修改

有文件变动时，对应的分支会亮起来：节点向外扩散光圈，光点沿枝条流向它，并显示：

- 正在改的文件和距今秒数，能区分是不是本会话的 Claude 改的；
- 本轮增删的行数；
- 同一轮改过的其他文件，最多 3 个，横条越短表示离现在越久。

45 秒没有新改动就熄灭，本轮行数重新计。

小窗的标题栏会显示几个工作树正在被修改，两页都有实时标记。工作树少时，空出的地方显示最近活动。

### 提交图

- 包含所有本地分支、远程分支和标签，并标出各工作树停在哪个提交。
- 上方的缩略图画出最近 3000 个提交，橙色框是当前显示的一段；拖动它可以跳到任意位置。底部的浅色起伏表示提交疏密，越高越密。
- 滚动列表浏览提交，指向一条就能看它改了哪些文件、各增删几行，点一下固定。文件少时下方画出增删条形图；二进制文件没有行数，会直接标明。改了多个文件时，行数旁的小横条表示各自改动的多少。
- 历史按需加载：不打开这一页就不读。

## 隐私与安全

- **只读**：只运行查询命令，不会改动你的仓库，也不会评论、合并或修改 PR。
- **默认不联网**：不会 `fetch`，也不上传任何内容；领先与落后以你上次拉取的结果为准。
- **开启 PR 状态后**：通过本机的 `gh` 向 GitHub 查询，只发送仓库名和已经推送过的分支名。登录信息由 `gh` 保管，插件不读取。关闭后立即停止。
- **读取的仓库外文件**：只有 `~/.claude.json`，并且只取其中用过的项目路径，用来找候选仓库。
- **保存的内容**：你手动添加的仓库路径、是否开启 PR 状态，以及少量调试用的操作计数和尺寸（例如面板滚动了几次）。只存在本机。

## 已知限制

- 界面只有中文。
- 有改动时约每 1.5 秒刷新一次，平时约每 3 秒。
- 新建、还没有被 git 跟踪的文件夹会逐级检查，每个工作树每轮最多读 200 个；一次放进更多文件夹时先看浅的，更深处的改动可能不会点亮。
- 主要在 Windows 桌面应用上使用；终端、VS Code 和手机端只经过自动测试，其中 VS Code 和手机端没有动画。
- PR 状态靠定时查询，不是 GitHub 主动通知，会晚十几秒到一分钟；每个仓库最多查 30 个分支。
- 小窗里不能用滚轮，请上下拖动或用方向键。

系统开启「减少动态效果」后动画会停下。

## 参与开发

```
git clone https://github.com/NanQiaoMi/claude-worktree-view
cd claude-worktree-view
claude --plugin-dir .
```

提交前请运行：

```
claude plugin validate .
claude plugin test .
```

| 文件 | 内容 |
| --- | --- |
| `hooks/register.tsx` | 入口：刷新、命令和各处界面 |
| `hooks/git.ts` | 读取工作树状态 |
| `hooks/graph.ts`、`hooks/overview.ts` | 读取历史，计算提交图和缩略图 |
| `hooks/pulls.ts` | 查询 GitHub PR，计算刷新间隔和变化 |
| `hooks/limbs.ts` | 工作树的枝干图形 |
| `hooks/reel.ts` | 桌面端可滚动的提交图 |
| `hooks/float.tsx`、`hooks/mini.ts` | 小窗 |
| `hooks/live.tsx` | 「正在修改」的实时信息 |
| `hooks/change.ts`、`hooks/shift.tsx` | 新建、移除工作树时的动画 |
| `hooks/unfold.tsx` | 展开分支时逐行淡入的详情，文件出现和消失时的动画 |

## 许可证

[MIT](LICENSE)
