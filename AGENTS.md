# mind-map 开发约定

新功能用 TypeScript 编写。每个任务从最新 `origin/main` 建立独立的本地 `feature/功能名` 分支和 worktree。本机验证并经人工 review 通过后，部署并验证同一提交。**部署验证通过后，才可由主工作区快进合入并推送 `main`。不推送功能分支。**

## 1. 创建或继续任务

- 主工作区只用于同步、管理 worktree 和集成。不要在 `main` 上直接开发或提交，也不要清理、暂存或覆盖别人的改动。
- 一个任务一个分支、一个 worktree。目录统一为 `<仓库根目录的父目录>\worktree\<仓库名>-<task>`，`<task>` 使用分支去掉 `feature/` 后的功能名。同一分支只在一个 worktree 检出，并行任务不共用目录或预览端口。
- 先用 `git worktree list` 和 `git branch -vv` 核对。继续同一任务时复用原分支和目录。遇到同名的其他任务，换一个功能名，不强制占用。
- 所有任务的计划、分析和设计文档统一存放在 `D:\jk_project\mind-map\plans`（独立本地仓库，各 worktree 共用）。任务完成后，更新对应 Wiki 的任务完成状态，在主题总览和任务卡中记录验收结果，区分待评审与已合入。

以下示例使用 Git Bash，从主仓库根目录执行。将 `graph-labels` 换成本次功能名。命令失败就停下排查，不跳过失败步骤。

```bash
ROOT="$(git rev-parse --show-toplevel)"
TASK=graph-labels
BRANCH="feature/$TASK"
WT="$(dirname "$ROOT")/worktree/$(basename "$ROOT")-$TASK"

git fetch origin main &&
git worktree add --no-track -b "$BRANCH" "$WT" origin/main &&
git -C "$WT" status -sb
```

例如，主仓库为 `D:\jk_project\mind-map` 时，`feature/graph-labels` 对应 `D:\jk_project\worktree\mind-map-graph-labels`。源码仓库的改动、测试和提交只在 `$WT` 内进行。提交信息用 `<type>: <简明中文描述>`，不跳过提交检查。

同步主线时，确认 `$WT` 干净且检出的是本任务分支，再从主仓库执行 `git fetch origin main && git -C "$WT" merge origin/main`。如有冲突，在任务 worktree 中解决并暂存冲突文件，再执行 `git -C "$WT" merge --continue`。

## 2. 随功能迁移 TypeScript

- 每次修改旧功能或修复缺陷，都把这次涉及的 JavaScript 逻辑迁到 TypeScript。大文件按职责拆分，例如修改导入时先提取并迁移解析函数，让原入口调用它。删除已替代的实现，避免同时维护 JS 和 TS 两份逻辑。
- 保持现有调用接口和文件兼容性。若所在模块尚未支持 TS，随改动接入该模块的编译和严格类型检查（如 `tsc --noEmit` 配合 `strict`），确保构建实际加载新实现。保留对外部文件的运行时校验。
- 为原行为和本次变化补回归测试，运行受影响模块的类型检查、测试和构建。涉及共享导图库时核对 Web 和 Obsidian 插件，涉及文件读写时用副本验证保存、重开及节点 UID、备注、附件的保留情况。

## 3. 本地启动与人工 review

从本任务的 worktree 启动改动后的入口。Web 编辑器示例如下，首次在新目录中分别安装导图库和 Web 依赖。示例使用 Node 24 和 webpack 4，端口被占用时换一个空闲端口。

```bash
(cd "$WT/simple-mind-map" && npm ci) &&
(cd "$WT/web" && npm ci) &&
(cd "$WT/web" && NODE_OPTIONS=--openssl-legacy-provider npm run serve -- --host 127.0.0.1 --port 18089)
```

- 实际打开页面，验证本次改动，确认服务来自本任务。若任务包含独立的 `web/local` 入口，按该目录的 README 构建、测试和启动，避免接管其他 worktree 的服务。插件改动在本机隔离测试库中验证。
- 提交后提供分支、worktree、`git -C "$WT" rev-parse HEAD` 的提交号、本地访问方式、复现步骤、预期结果、已验证项和未验证项。保留功能预览供人检查，说明如何停止。纯文档变更提供文件和差异供审阅。
- **等待人工明确通过当前版本。** 自动测试通过或没有收到反馈都不算批准。需修改时回到原 worktree，重新验证、启动并提交 review。通过前不合入 `main`、不推送、不删除 worktree。

## 4. 推送前部署验证

- 确认部署授权和目标环境，用人工通过的提交生成部署产物。按改动范围核对实际加载的版本，验证入口可用并复测本次功能。本地预览、构建和自动测试不能替代部署验证。
- Web 从部署地址打开编辑器，用导图副本验证改动及保存、重开。Obsidian 插件安装到指定测试库，重新加载后验证插件版本和受影响的操作。涉及共享导图库时两端都要验证。
- 在任务卡中记录完整提交号、产物版本、目标环境、验证步骤和结果。未获授权、无法部署或验证未通过时，保留分支和 worktree，停止合入和推送。纯文档变更无部署对象时说明情况，不自行跳过验证。

## 5. 合入 main、推送与清理

回到主仓库，跨会话时按 `git worktree list` 恢复 `WT` 和 `BRANCH`。分别从人工评审和部署验证记录填写 `APPROVED` 和 `VERIFIED_SHA`，两者必须与任务提交一致。

- 确认两个工作区都干净。若本地 `main` 有未推送的提交，只有确认它们都来自本任务上次失败的推送，才能继续。
- 任务提交须包含本地 `main` 和最新 `origin/main` 的历史。用 `git merge --ff-only` 将 `main` 快进到已验证的提交，避免在验证后生成新的合并提交。

```bash
APPROVED='<人工通过的完整提交号>'
VERIFIED_SHA='<部署验证通过的完整提交号>'
test -n "$VERIFIED_SHA" && test "$VERIFIED_SHA" = "$APPROVED" &&
git fetch origin main &&
test -z "$(git status --porcelain)" &&
test -z "$(git -C "$WT" status --porcelain)" &&
test "$(git -C "$WT" branch --show-current)" = "$BRANCH" &&
test "$(git rev-parse "$BRANCH")" = "$APPROVED" &&
git merge-base --is-ancestor main "$APPROVED" &&
git merge-base --is-ancestor origin/main "$APPROVED" &&
git switch main &&
git merge --ff-only "$APPROVED" &&
test "$(git rev-parse HEAD)" = "$APPROVED" &&
git push origin main
```

若任务分支未包含最新 `origin/main`，按第 1 节将主线合并到任务分支。**合并或修改导致提交号变化时，必须对新提交重新完成本机验证、人工 review 和部署验证，更新两个提交号后再合入和推送。** 推送被拒时保留分支和 worktree，核对分歧，禁止强推。

推送成功后，先停止本任务的预览，检查 `git -C "$WT" status --ignored --short`，另存需保留的本机资料（包括被忽略的样图和配置）。确认远端已包含通过的提交、目录仍属于本任务且干净后，再移除该 worktree。不要使用 `--force`。

```bash
git fetch origin main &&
git merge-base --is-ancestor "$APPROVED" origin/main &&
test "$(git -C "$WT" branch --show-current)" = "$BRANCH" &&
test "$(git -C "$WT" rev-parse HEAD)" = "$APPROVED" &&
test -z "$(git -C "$WT" status --porcelain)" &&
git worktree remove "$WT" &&
git worktree list
```
