# 图迹 · 本机 Web 试用版

直接打开 [系统边界](http://127.0.0.1:18088/) 或 [查验路线](http://127.0.0.1:18088/?map=route)。页面使用当前仓库的 `simple-mind-map/index.js` 渲染。原版 Web 编辑器保留在 [/editor/](http://127.0.0.1:18088/editor/)，使用仓库已有的静态构建，移除本地副本中的统计脚本并限制联网。原版的云端功能不在试用范围。

## 三个操作

1. 选网关，点「链路」。两侧按方向列出邻居，点击任一邻居继续追踪。查看全部连线可以搜协议。普通导图按归属折叠，避免把所有业务箭头画在画布中央。双向边按原声明左右排列，用双箭头显示。
2. 按 `/` 搜索节点名或完整 UID。选中后可聚焦，返回恢复进入前的视口和折叠。聚焦期间只读，导出仍为整图。菜单「层级」控制展开深度。悬停父节点可切换单支折叠。
3. 双击标题或点击编辑。单击查看备注、上下游和图片。粘贴图片或选文件添加，点侧栏缩略图放大。拖节点到新父节点可移动，右侧也有移动和复制按钮。点击书本图标复制 Wiki 章节双链。

## 文件与恢复

- 两个样例在 `.run/maps/`，仅在本机使用，未进入 Git。首页示例是读取副本，点保存时选新文件。后续使用「打开」选该文件。只有点保存或 Ctrl+S 才会写回，浏览操作不写文件。保存时对照打开时的内容，发现外部修改就中止，另存副本保留未保存修改。并发写入没有跨应用文件锁。
- 旧图缺少 UID 或版本时先提示，接受后在内存升级，另存新文件。裸树可在菜单选择另存旧版树结构。复制为新图会分配新图 ID，另存评审副本保留图 ID。缓存只作为本浏览器同站点最近一份草稿的恢复入口，有效期 24 小时。大图可能超出浏览器配额，请以实际保存情况为准。
- 保留完整 SMM 的布局、主题、视口、附件和未知字段。试用画布采用统一样式与自动适配，富文本显示为纯文本，编辑该标题会改为纯文本。细节样式、概要显示和复杂排版可在原版核查。只加载内嵌本地常用图片，每次插图限 8 MB。样例保留源节点文字和可复制的章节引用，尚未做章节索引或断链检查。
- 系统图分组下的业务边存放在 `root.data.mmMeta.edges`，保留各自的标签、双向、虚线和并行线路。标准关联线字段按同终点合并标签，原版编辑器可能会叠线。查验图的父子边直接承载流程，条件也写在标题上。新增、移动和复制流程节点会同步父子边。原版编辑器没有这套扩展的同步逻辑，修改后请核对。

## 运行与停用

在本目录用 PowerShell 操作。已有服务运行时无需重复启动。`node start.cjs` 只绑定回环地址，无守护进程。日志在 `.run/web.log`，进程号在 `.run/pid.txt`。`.\stop.ps1` 确认 PID 和脚本路径后停止。重启电脑后需重新启动。不要将目录挂到公开站点。

```powershell
node build.cjs
node start.cjs
node --test model.test.mjs plugin.test.mjs
node verify.cjs
```

构建优先用当前工作树依赖，缺少时复用相邻 mind-map 中已安装的库和 Web 依赖。自动化验证使用 Chrome 与 Playwright，需默认两个样例。`.run/` 包含本地资料、转换说明 JSON、构建产物与独立 Codex 配置，需单独保留，重建时不要清空。服务器仅提供页面和 `.run/maps/` 中的 SMM，其他文件不对浏览器开放。在同一台电脑上其他进程也可能访问回环地址。

## Codex CLI 插件

插件 `wiki-map@mind-local` 安装在独立的 `.run/codex-home`。在本目录运行 `.\codex-local.cmd plugin list --marketplace mind-local --json` 查看。运行 `.\codex-local.cmd` 进入该配置的 CLI。独立配置不复制个人凭据，使用模型可能需要登录。公司资料只在获准环境和模型下使用。

该插件提供技能和本地 Node 命令。示例请求可写「用 wiki-map 查找两个同名的节点，先列出路径，只修改我确认的那个节点的备注，另存到 .run/maps 中供审阅」。候选生成后在页面右上角「… → 打开 AI 候选」读取。模型不会由网页自动调用。原版工具栏的 AI 按钮与此插件无关。

```powershell
node plugins/wiki-map/tools/mind.mjs find .run/maps/01-system.smm port-device
node plugins/wiki-map/tools/mind.mjs get .run/maps/01-system.smm system-dev
```

只在新配置或插件更新时按 [插件文档](https://developers.openai.com/codex/plugins/build) 重新注册本地目录和安装插件。在本目录执行 `.\codex-local.cmd plugin marketplace add .` 和 `.\codex-local.cmd plugin add wiki-map@mind-local`。安装后使用的是缓存副本。技能文件详见 `plugins/wiki-map/skills/wiki-map/SKILL.md`。解析只覆盖本次两种 Mermaid 写法，不能推断未声明的箭头或发起自动发布。
