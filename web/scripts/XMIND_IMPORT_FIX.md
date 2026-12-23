## 旧版 XMind 图片与备注导入修复

XMind 8 可以按任意顺序保存同一备注的 `plain` 和 `html`。旧代码只读第一个子元素下固定深度的第一段文本，遇到纯文本在前或嵌套样式时会漏掉备注，也会截断多段内容。现在优先读取完整的非空 `plain`，缺失时从 `html` 提取文字，保留段落、空行、换行和行内空格。导入的是备注正文，不保留字体、颜色等样式。

旧版 `content.xml` 导入现在会读取 `xhtml:img` 引用的压缩包附件，等待图片读取并填写 `image`、`imageSize`。没有尺寸时读取原图尺寸；只有一个尺寸时保持原图比例。缺少被引用的受支持图片附件会导致导入失败，避免静默丢图。

`detached` 自由主题追加为父主题的普通子分支，保留文字、图片和子树，位置由普通树布局重新计算。原有 attached 分支顺序和概要下标保持不变。合并 mochi0x0 的实现后，新旧格式的其他画布均保存在根节点的 `data.freeNodeTrees`；新版支持选择主画布，旧版以第一个画布为主。图片类型仍为 JPG/JPEG/PNG/GIF/WebP。

Web 的 `vue.config.js` 将 `simple-mind-map` 包及其子路径指向本仓库源码。两个目录都需要安装依赖：

```powershell
cd D:\jk_file\mind-map\simple-mind-map
npm install
cd ..\web
npm install
```

启动修改后的本地网页（Node 24 + Webpack 4 需要 legacy provider）：

```powershell
$env:NODE_OPTIONS = '--openssl-legacy-provider'
npm run serve
```

终端会输出本地访问地址。已有本地进程需重启；官方在线版、已安装客户端不会随本地源码改变。生产构建运行 `npm run build`，输出根目录 `index.html` 和 `dist/`，用静态 HTTP 服务加载。

在网页中重新导入原 `.xmind` 并另存为新的 `.smm`。旧 SMM 缺少的内容不会自动恢复。如果已经对 SMM 做过编辑，先备份，再按节点路径逐项核对并合并备注。要查看折叠分支内的备注图标，在画布空白处右键选择“展开所有”。

## 回归验证

测试使用真实 Chromium 渲染、本地原文件，不上传到外部服务。需要 Playwright 自带 Chromium，或指定已安装浏览器：

```powershell
cd D:\jk_file\mind-map\web
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm run test:xmind -- 'D:\jk_file\软件知识\artifical intelligence\artificial intelligence.xmind'
npm run test:xmind -- 'D:\jk_file\软件知识\artifical intelligence\model build.xmind'
```

在 `npm run test:xmind` 的输入文件后可追加新 SMM 输出路径。脚本拒绝覆盖已有 SMM，并同时生成 `.png` 截图。

不依赖本地导图或浏览器的回归测试可在 `web` 目录运行 `node --test ../plugin/tests/exchange-formats.test.cjs`。用例覆盖备注表示顺序、嵌套文本、CDATA、换行实体、空备注、自由主题和其他画布。

验证原 XML 中第一个画布 attached/detached 节点的文字和层级路径、逐张图片字节、图片尺寸和浏览器解码、SVG 图片数量，以及实际 SMM 导出序列化后重新载入（含 imgMap 去重存储）。另有自由主题独立分组、大写扩展名、缺失单边尺寸、附件缺失报错、新版 JSON 多画布选择及未选画布保留、旧版多画布图片、XMind 多画布图片导出再导入的合成用例。导出时根节点图片写入对应画布的 `rootTopic.image`。

浏览器脚本在首次导入和 SMM 保存重开后都逐节点校验原 XML 的纯文本备注，并核对渲染的备注图标数量。两份样本均通过验证。

| 样本 | 节点 | 备注 | 图片 |
| --- | ---: | ---: | ---: |
| `artificial intelligence.xmind` | 252 | 102 | 12 |
| `model build.xmind` | 415 | 211 | 32 |

接口变化：直接调用 `transformOldXmind(content, files)` 的使用方应 `await` 返回值；应用内已更新 `parseXmindFile` 调用。
