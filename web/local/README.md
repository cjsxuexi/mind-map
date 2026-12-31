# 图迹 · 本机 Web 试用版

直接打开 [系统边界](http://127.0.0.1:18088/) 或 [查验路线](http://127.0.0.1:18088/?map=route)。一个文件只使用一种主视图。系统边界只显示 SVG 关系图，查验路线和普通导图由仓库的 `simple-mind-map/index.js` 渲染。`/editor/` 复用本地工作台的展示和编辑能力，原版 Web 编辑器保留在 [/editor-classic/](http://127.0.0.1:18088/editor-classic/)，使用仓库已有的静态构建，移除本地副本中的统计脚本并限制联网。原版的云端功能不在试用范围。

## 浏览关系与导图

1. 在「系统边界」的关系图中，23 个业务节点按 7 个分组着色，圆点大小反映直接相邻节点数。协议、端口和路径直接标在线上。26 条关系中有 18 条带标签，例如两条 `HTTP / WS` 都指向 `port-gateway`。箭头沿用源图方向，双向、虚线、并行关系分别保留。分组可在图例中点选。仅展示原图声明的关系，独立节点和没有连到主图的链路也会显示。
2. 点击节点突出显示它的直接上下游、连线和标签。右侧保留「节点详情」，按关系列出方向、协议和相邻节点。点名称继续追踪。比如网关的 6 个邻居对应 7 条关系，其中两条通往同一节点。点空白、点「显示全部」或按 Esc 取消高亮。「全部连线」可以搜协议，「链路」可以单独查看当前节点的上下游。
3. 拖动空白处平移，滚轮或加减按钮缩放。手动调整后，编辑节点、撤销和重做都会保留当前缩放和位置。点「适应画布」或重新打开文件可恢复全图视图。缩放和平移仅在当前页面生效。关系图中拖动节点会修改布局，保存后重开仍保留节点坐标。
4. 按 `/` 搜索节点名或完整 UID。需要查看分组时点总图图例。只有导图提供层级和分支编辑工具。导图选中后可聚焦，返回恢复进入前的视口和折叠。聚焦期间只读，导出仍为整图。菜单「层级」控制展开深度。悬停父节点可切换单支折叠。
5. 双击节点或点击编辑。单击查看备注、上下游和图片。粘贴图片或选文件添加，点侧栏缩略图放大。在导图中可以拖动节点更改父节点，右侧也有移动和复制按钮。

### 一份文件中的多棵树

工作台先放主树，再按文件顺序放置带有效 `customLeft` 和 `customTop` 的游离树。两棵树的可见分支重叠时，靠后的树会和缺少坐标的树一起排在下方。展开、折叠后会按当前可见范围重新排列。搜索同名节点时，可通过结果中的根标题和路径区分画布。

聚焦只显示选中的子树，返回恢复原视图。自动排列只影响显示，保存仍保留文件中原来的坐标和完整分支。

## Wiki 章节直达

点节点详情里的书本标题，在当前页阅读该节及其子节，按 Esc 返回。阅读器保留表格和代码块，Mermaid 显示源码，外链和图片不会加载。点「Obsidian」按[官方 URI 规则](https://obsidian.md/help/uri)在指定库新标签打开。首次打开新库请等 Obsidian 完成索引，若停在页首，再点一次。浏览器可能询问是否打开客户端。「复制」可离线复制带完整标题的双链。

用「＋ 引用章节」按标题或相对路径筛选并添加。一个节点可引用多节。已绑定或文件内重名的标题不可再选。「移除」可撤销。聚焦时只能阅读。保存仍按下方文件规则操作。

### 在 Wiki 里引用导图

1. 从本机服务打开已登记的完整 SMM，选一个节点，点详情中的「生成 Wiki 链接」。可按名称、路径或 UID 搜索，勾选多个节点。点「改为整图」可清空选择。
2. 点「复制 Markdown」，粘贴到对应 Wiki 章节原图所在位置。点「复制链接」可以单独复制 URI。两种方式都只记录固定别名、`mmMeta.mapId` 和可重复的 `uid`，例如 `[查看两处节点](wiki-smm://open?map=demo.smm&mapId=demo&uid=a&uid=b)`。共享正文不保存服务地址、盘符或库名。
3. 打开后，目标节点用橙色标出，导图展开相关分支。点顶部的目标名称切换详情，点「退出定位」清除标记。节点改名或移动仍能定位。图 ID 不符或任一 UID 缺失时，整条链接失效。

生成前会核对登记的文件名及内容。通过「打开」选择同一份文件也可生成链接。同名但内容不同的副本、未登记的私有文件、未保存改动或缺少稳定 ID 的旧图不能直接生成链接。先保存完整文件，配置 `maps` 别名，通过 `?map=别名.smm` 重新打开。

**在网页里看章节**　阅读器将 `wiki-smm://open` 转成当前页面的查询参数，同一部署下直接打开新标签。原有的回环地址链接仍可在阅读器中使用。其他网址、图片和文件链接只显示文字。

**在 Obsidian 里打开**　Windows 上每位用户首次使用时，在 `web/local` 用 Windows PowerShell 和 Node 24 执行第一行。弹出 “Open external link?” 时，确认指向可信的图，选择 “Open Link”。无需安装 Obsidian 插件。无法调用自定义协议的客户端可用正文中的相对路径「SMM 源文件」取文件，节点定位需要支持该协议的客户端或网页阅读器。

```powershell
.\wiki-link.ps1 Install -BaseUrl 'http://127.0.0.1:18089/'
.\wiki-link.ps1 Status
# 迁移服务时替换为实际的受信任地址，支持端口与路径前缀
.\wiki-link.ps1 Set -BaseUrl 'https://maps.example.org/team/mind-map/'
# 不再需要时注销当前用户的协议并移除本工具安装的文件
.\wiki-link.ps1 Remove
```

安装写入当前用户的 `HKCU\Software\Classes\wiki-smm` 和 `%LOCALAPPDATA%\WikiSmm`。启动器独立于源码工作区，每次读取该目录下 `settings.json` 的 `baseUrl`。更换 Node 安装位置或升级启动器后重新执行 Install。链接不能覆盖服务地址。新服务需支持相同的查询参数、别名和图数据。其他打开方式也可以实现该协议，用 `map-uri.ts` 的 `wikiTarget` 解析目标。此处只提供 Windows 启动器，未将本机服务开放到局域网。

### 本机配置

在本目录的 `.run/local.json` 配置本机入口，使用 UTF-8。以下为示例，按实际位置更换。每次请求重读配置。

```json
{
  "maps": {
    "01-system.smm": { "repo": "wiki", "path": "_smm/domain-a/01-system.smm" },
    "02-route.smm": { "repo": "wiki", "path": "_smm/domain-b/02-route.smm" }
  },
  "wiki": [
    {
      "repo": "wiki",
      "root": "D:/wiki",
      "vault": "wiki",
      "files": ["domain-a/architecture.md", "domain-b/spec/analysis.md"]
    }
  ]
}
```

- `maps` 将固定别名映射到当前版本 Wiki 根目录下的相对路径，也兼容原来的绝对路径字符串。整体搬迁 Wiki 时，使用相对路径的图与正文共用一个 `root`，改库名时同时更新 `vault`。图改名或移到其他目录时，保留别名，只改映射的 `path`。配置优先，文件缺失时不会改读旧副本。未映射的本地样例和候选仍从 `.run/maps/` 读取。
- 每个 Wiki 来源只开放 `files` 列出的 Markdown 文件。路径相对 `root`，使用正斜杠。只列出有权在本机阅读的文件。将 `vault` 设为该目录对应的库名或库 ID，省略可关闭客户端跳转。换机器只改本机配置。
- 共享的 `data.wikiRefs[]` 记录 `repo`、`path`、`heading` 和可选的 `version`。固定版需要单独添加同一 `repo` 的配置项，设置 `version`（如 `review-1`）并将 `root` 指向对应的只读快照。快照由使用者维护，缺少该版本时不会打开当前版。没有对应的独立库就省略该项的 `vault`。
- 搜索按需索引标题、行号和相对地址，排除代码围栏等内容。添加、阅读和跳转时重新检查访问权限及完整标题的唯一性。缺少配置、失效、重复或离线时保留复制入口。服务只读取原文，不修改 Wiki，不缓存正文。

## 文件与恢复

- 要写回已有文件，先用「打开」选中原件，再点「保存」或按 Ctrl+S。写入前和提交前都会对照打开时的内容。若发现外部改动，停止写入并保留当前编辑。提交后回读内容，确认一致才标记已保存。浏览器之间会尝试独占写入，没有跨应用文件锁。
- 首页、双击登记图、恢复草稿和升级旧图等没有原件写入句柄的场景，首次保存时填写新文件名，再点「选择文件夹并保存」。工作台只检查并创建该文件，不列出目录内容，也不持久化目录句柄。所有同名文件（包括空文件）均拒绝覆盖。成功保存后可继续用 Ctrl+S 写回新文件。「另存评审副本」也使用这个流程。
- 不希望授权文件夹时可选「下载副本」。不支持目录选择的浏览器直接下载。下载不会切换当前文件或清除未保存状态。若创建新文件后系统拒绝写入，目标目录可能留下一个空的新文件，请保留页面并换名另存。
- 旧图缺少 UID 或版本时先提示，接受后在内存升级，另存新文件。裸树可在菜单选择另存旧版树结构。复制为新图会分配新图 ID，另存评审副本保留图 ID。缓存只作为本浏览器同站点最近一份草稿的恢复入口，有效期 24 小时。大图可能超出浏览器配额，请以实际保存情况为准。
- 保留完整 SMM 的布局、主题、视口、附件和未知字段。试用画布采用统一样式与自动适配，富文本显示为纯文本，编辑该标题会改为纯文本。细节样式、概要显示和复杂排版可在原版核查。只加载内嵌本地常用图片，每次插图限 8 MB。
- 关系图用同一份 `.smm` 保存 UID、分组归属和备注。`view.ts` 在打开时根据 `role=overview`、`mmMeta.groups > 0` 且没有自由树选择关系图，与文件名无关。带自由树的文件仍用导图，以免遗漏其他画布。系统图的主画布、链路和详情都读取 `root.data.mmMeta.edges`，保留多行标签、双向、虚线和并行线路。原文件的标准关联线字段仅保留兼容性，原版编辑器中同终点的线可能重叠。查验图的父子边直接承载流程，条件也写在标题上。新增、移动和复制流程节点会同步父子边。原版编辑器没有这套扩展的同步逻辑，修改后请核对。

- 编译入口会先运行同一套 SMM 校验，再生成稳定的 `mmMeta.graphLayout`。`mmMeta.edges` 是关系的唯一来源，每条关系都有独立 `edgeId`，并行、方向、标签、虚线、控制点和未知字段会随完整 SMM 一起保存。已打开原件时可点击「编译并覆盖原图」，没有原件句柄时显示「编译并保存副本」，命令行可运行 `node compile.mjs path/to/map.smm`，编译失败不会写入源文件。旧 `associativeLineTargets` 会在首次编译时给出迁移诊断，无法无损表示并行关系时会阻止保存。

## 保存前校验

浏览器打开 `.smm` 或登记的样图前，会先用 `validator.ts` 检查根节点、每棵树的节点 UID、关系端点、图片键和 Wiki 引用。错误会阻止打开，问题列表显示严重程度、规则编号、节点 UID、JSON 路径和修复提示。点击「校验当前导图」可以复查内存中的未保存版本，校验不会写回源文件。旧图缺少 UID、图 ID 或格式版本时只显示升级警告，仍沿用旧图的另存升级流程。

命令行使用同一套规则，失败返回非零退出码并且只读源文件。

```powershell
node check.cjs path\to\map.smm --config-dir .
node check.cjs path\to\map.smm --wiki-index path\to\wiki-index.json --json
```

`--config-dir` 会读取该目录下 `.run/local.json` 并生成当前 Wiki 标题索引。也可以通过 `--wiki-index` 传入浏览器同样的 `{ "chapters": [...] }` 索引。没有索引时状态为「未核验」，引用文件未授权或未登记时为「未授权或未索引」，索引中的唯一标题全部匹配时为「已验证」。规则编号以 `MAP`、`NODE`、`UID`、`EDGE`、`IMG`、`WIKI` 开头，`smm.schema.json` 是可关联编辑器的本地完整文件 Schema，服务也通过 `/schema.json` 提供。

## 版本差异审阅

在右侧切换「版本差异」标签，当前编辑器内容会与输入框中的指定 commitID 比较。下拉框只提供 `current` 和 `last` 两个快捷值，也可以手动输入分支名、tag 或 commitID。结果包含节点、路径、备注、章节、图片、形状和关系变化。

- 比较前会要求两份文件使用相同的 `mmMeta.mapId`。缺少图 ID、重复 UID 或缺少基线时会停止，不会猜测同名节点。
- 节点按 UID 对齐。移动子树只报告移动的根节点，后代仍保持原 UID。标题、同级顺序、备注、Wiki 章节、图片内容和形状分别列出。
- 图片按内容摘要比较，因此仅替换 `imgMap` 键不会产生业务差异。画布位置、缩放、折叠和视图状态会被忽略。
- 没有稳定边 ID 时，连线增删分开列出。`root.data.mmMeta.reroutes` 中记录明确的 `{ from, oldTo, newTo, label? }` 操作时，报告会合并为改道并展示旧、新去向。

也可以在本目录运行命令行报告。输入文件时使用 `node diff.cjs before.smm after.smm --json`。对已登记的导图使用 `node diff.cjs --map name.smm --from HEAD~1 --to HEAD --json`。命令只读源文件和 Git 对象，不会写回导图。

## 运行与停用

在本目录用 Windows PowerShell 操作。服务仅监听 `127.0.0.1`。不要将目录挂到公开站点。

- `node start.cjs` 按需注册并启动当前登录用户的 Windows 计划任务 `MindMap-Local-18088`。任务以普通权限运行，不依赖启动终端，无运行时长上限，不设开机或登录触发器。重复启动会检查已有服务。注销或重启电脑后需要再次启动。
- 任务中的 `worker.ps1` 监控 Node 进程，意外退出后间隔 3 秒重试，最多连续 3 次，稳定运行 60 秒后重置次数。Windows 任务本身也配置了失败重试。反复异常时查看 `.run/web.log` 的 UTC 时间、进程号、退出码及异常信息。
- 用 `.\manage.ps1 Status` 核对计划任务与监听进程，或打开 [健康检查](http://127.0.0.1:18088/health) 查看进程号和运行秒数。`.run/pid.txt` 记录最近一次启动的进程号。
- `.\stop.ps1` 停止任务和服务，需要时用 `node start.cjs` 再次启动。`.\manage.ps1 Remove` 同时停止并注销本目录的任务，保留样例和日志。
- 下面的构建和检查命令供开发时使用。

```powershell
npm ci
npm run build
node start.cjs
npm test
npm run verify:save
npm run verify
```

在 `web/local` 运行上面的命令，使用 Node 24，服务和单元测试直接导入可擦除类型的 `.ts`。本目录的 `npm ci` 安装锁定的 Markdown 解析库、TypeScript 编译器及类型声明。esbuild、Playwright 及导图库依赖优先用当前工作树已安装的版本，缺少时复用相邻 mind-map 中已安装的库和 Web 依赖。自动化验证使用 Chrome 与 Playwright，需默认两个样例。配置 Wiki 后还会用两图的来源章节做浏览器回归。

单独验证多画布时，先在本工作区的 `web` 和 `simple-mind-map` 目录安装依赖。启动本机工作台后，在 `web/local` 运行 `npm run verify:forest`。脚本使用合成数据和 Chrome 临时文件，可用 `MAP_PORT` 指定本工作台端口，默认 18127。它会检查坐标冲突、分支展开、同名搜索、聚焦返回、保存重开和性能模式下的画布外节点。

独立 worktree 可先设置 `$env:MAP_PORT='18089'` 再启动和验证，停止时用 `.\manage.ps1 Stop -Port 18089`。`.run/` 包含本地资料、配置、构建产物和日志，重建时不要清空。章节接口只接受同源 JSON 请求，其他本机进程仍可能访问回环地址。请在可信的个人电脑上使用。

## TypeScript 渐进迁移

本地 Web 入口可以独立迁移。新功能用 TypeScript 编写，修改旧代码时按职责迁移相关模块，迁完删除旧实现。不要手工维护同名 JS 和 TS 两份源码。沿用现有 esbuild，浏览器仍加载 `.run/app.js`。

- `npm run typecheck` 单独执行严格检查。`npm run build` 和 `node build.cjs` 都先执行 `tsc --noEmit`，成功才打包。`allowJs` 允许引用原模块，`checkJs` 暂时关闭，存量 JS 还没有相同的类型保障。参考 [TypeScript 迁移指南](https://www.typescriptlang.org/docs/handbook/migrating-from-javascript.html) 和 [esbuild 的 TypeScript 说明](https://esbuild.github.io/content-types/#typescript)。
- 已迁移的范围包括 `graph.ts` 主图、`layout.ts` 布局、`network.ts` 链路弹窗，以及 `edge-labels.ts` 标签、`svg.ts` 元素创建、`view.ts` 视图选择与关系输入检查。标签通过 SVG 文本节点写入。节点拖动只更新相关连线，松手后重新避让。
- 建议下一阶段先迁移 `model.mjs` 的文件解析、索引、保存冲突检测，再按功能拆出 `app.js` 的事件和文件操作。用完整文件往返、未知字段保留、异常输入和浏览器回归作为验收条件。保留外部文件运行时校验。[类型标注编译后会被擦除](https://www.typescriptlang.org/docs/handbook/2/basic-types.html#erased-types)，无法保证输入有效或自动加快渲染。性能变化要实测布局、首绘和拖动。
- 原版 `web/src` 使用 Vue 2、Vue CLI 4 和 webpack 4，`simple-mind-map/src` 仍是 JS。两者与本地入口分开排期。先补导图库公开接口的类型和测试，再逐个接入原版组件。调整共享代码时同时验证 Web、库打包及 Obsidian 插件，避免影响已有消费者。

## Codex CLI 插件

插件 `wiki-map@mind-local` 安装在独立的 `.run/codex-home`。在本目录运行 `.\codex-local.cmd plugin list --marketplace mind-local --json` 查看。运行 `.\codex-local.cmd` 进入该配置的 CLI。独立配置不复制个人凭据，使用模型可能需要登录。公司资料只在获准环境和模型下使用。

该插件提供技能和本地 Node 命令。示例请求可写「用 wiki-map 查找两个同名的节点，先列出路径，只修改我确认的那个节点的备注，另存到 .run/maps 中供审阅」。候选生成后在页面右上角「… → 打开 AI 候选」读取。模型不会由网页自动调用。原版工具栏的 AI 按钮与此插件无关。

```powershell
$file = (Get-Content .run/local.json -Raw -Encoding UTF8 | ConvertFrom-Json).maps.'01-system.smm'
node plugins/wiki-map/tools/mind.mjs find $file port-device
node plugins/wiki-map/tools/mind.mjs get $file system-dev
```

只在新配置或插件更新时按 [插件文档](https://developers.openai.com/codex/plugins/build) 重新注册本地目录和安装插件。在本目录执行 `.\codex-local.cmd plugin marketplace add .` 和 `.\codex-local.cmd plugin add wiki-map@mind-local`。安装后使用的是缓存副本。技能文件详见 `plugins/wiki-map/skills/wiki-map/SKILL.md`。解析只覆盖本次两种 Mermaid 写法，不能推断未声明的箭头或发起自动发布。

## SMM LSP

`web/local/lsp.cjs` provides a stdio Language Server Protocol entry point for JSON `.smm` files. Start it from `web/local` with `npm run lsp`, then configure the editor to launch `node lsp.cjs` as the `.smm` language server.

The server keeps opened text in memory and publishes diagnostics on open and change. It reuses `validator.ts` rule codes and paths, resolves UID definitions, returns UID references and inbound relationship targets, and jumps from a `wikiRefs[].heading` value to an authorized Wiki heading. Positions use LSP UTF-16 offsets, so Chinese text and emoji retain the correct locations.

The server only reads configured Wiki files from `.run/local.json`. Missing configuration, denied directories, unavailable Wiki indexing, malformed JSON, or incomplete input leave the source buffer untouched. Structural diagnostics continue without Wiki data, with `smm.schema.json` available as the editor fallback when the LSP is disabled.
## 受控只读阅读件

`share.cjs` 从审阅过的完整 `.smm` 生成独立离线阅读包。阅读包保留节点 UID、备注、内嵌图片、隐藏分支和获准的 Wiki 出处，入口没有编辑、写回、外部 AI 或外链资源加载。包内只保存来源提交哈希和相对章节信息，不保存源文件盘符。

```powershell
node share.cjs create source.smm reader-review-1 `
  --version review-1 `
  --commit 0123456789abcdef `
  --read-token reader-token `
  --edit-token editor-token `
  --wiki-ref wiki:domain/architecture.md#2.1 系统边界总图
```

阅读包生成后，打开 `index.html#access=reader-token`。凭据只用于入口校验，包本身应放在原有文件或站点权限范围内。未获准的凭据只能看到拒绝页，包构建会拒绝绝对路径、外部 URL、未获准 Wiki 引用和个人复习字段。

编辑者提交候选 JSON，候选只包含 UID、旧值、新值和理由，不覆盖源图。审核人采用后生成新的版本目录，旧目录仍可从原提交重建。

```powershell
node share.cjs candidate reader-review-1/reader-package.json request.json candidate.json `
  --editor-token editor-token --author colleague
node share.cjs approve reader-review-1/reader-package.json candidate.json reader-review-2 `
  --reviewer reviewer --review-token editor-token --version review-2 --commit fedcba9876543210
```

验证阅读包使用 `npm run verify:reader`，它会在 `file://` 干净浏览器中检查授权、搜索、折叠、图片、章节复制和无外部网络请求。
