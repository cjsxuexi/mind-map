# mind-map 部署方案（待 review，尚未部署）

日期：2026-12-22。目标：`ssh portman@192.168.50.16`。
方案文件输出到本地 `D:\jk_file\mind-map\doc\deploy-plan\`，同份内容纳入仓库。

## 建议方案与边界

先部署个人使用的静态 Web 编辑器：已提交的 `index.html`、`dist/` → Nginx 容器 → 主机回环端口 `127.0.0.1:18088` → SSH 隧道 → Windows Chrome/Edge 的 `http://localhost:18088/`。

本阶段不需要数据库、Node 服务、服务器 GitHub 私钥或更改现有 Nginx／业务服务。容器仅提供网页资源；导图默认写入浏览器 localStorage，或由浏览器选择本地文件保存（`web/src/api/index.js`、`Toolbar.vue`）。换浏览器、端口、域名或清理站点数据不会迁移已有缓存。**每次重要编辑后导出 SMM，原始 XMind 和 SMM 单独备份。服务器目录备份不包含浏览器里的导图。** 大图片可能超出 localStorage 配额，优先使用文件保存并验证重开。

本次只交付方案和模板，不启动容器、不拉镜像、不传文件到服务器、不修改端口或防火墙。下面部署命令均为 review 通过后的操作步骤。

AI 检索、局部修改、共享文件持久化和 business_wiki 集成仍是后续开发项。现有 Web AI 代码请求访问者电脑的 `http://localhost:<port>/ai/chat`（`web/src/utils/ai.js`），直接部署到服务器不能使其可用。本阶段不启动 `web/scripts/ai.js`，不填 API key；上线验收不包含 AI 按钮。Obsidian 插件是另一种宿主交付，不随静态站点自动安装。

## 只读核查结果

| 项目 | 实测／判断 |
| --- | --- |
| SSH | 当前 Windows 的现有 SSH 配置可非交互登录 portman |
| 操作系统 | Ubuntu 18.04.4，Linux 4.15，x86_64 |
| 账号 | uid/gid 20186，已在 docker 组 |
| Docker / Compose | 24.0.2 / v2.40.3，读取 Docker 信息成功 |
| 磁盘 | 根分区约 7 TB，剩余约 1.2 TB，使用率 82% |
| 工具 | tar、sha256sum、curl 存在 |
| 18088 | 本次未发现 TCP 监听；执行前需复查 |
| 目录／名称 | 未发现 `/home/portman/mind-map`、`/home/portman/apps/mind-map` 或名称含 mind-map 的现有容器 |
| 镜像 | 本机缓存 nginx:1.27-alpine，未显示 RepoDigest；本方案不直接采用该旧镜像 |

主机上已有大量监听端口，故只增加独立 Compose 项目，不操作现有服务。主机系统较旧；镜像下载、当前镜像在旧内核上的运行、SSH 转发权限与浏览器端功能仍需实际部署时验收。未验证 Docker Hub 连通性，也未做远端运行测试。

## 版本、目录和模板

应用版本锁定已验证的 `ff153e7182edb26cf71db8d7daaffea5bfcbb861`，包含本地 XMind 修复及 mochi0x0 合并。直接发布该提交内的静态构建，不在共享主机上重新 npm install。

拟使用官方 `nginx:1.30.9-alpine`，部署时先拉取并记录实际 RepoDigest，在 `.env` 中锁定摘要；若官方标签不可拉取，暂停并调整镜像来源，不自动退回 latest。官方标签及只读挂载用法依据 [Nginx 官方镜像](https://hub.docker.com/_/nginx)。

```text
/home/portman/apps/mind-map/
  compose.yaml                 # 本目录模板
  nginx.conf                   # 本目录模板
  .env                         # 锁定 RELEASE_DIR 与 NGINX_IMAGE
  incoming/mind-map-app.tar
  incoming/mind-map-app.tar.sha256
  releases/ff153e7182edb26cf71db8d7daaffea5bfcbb861/
    index.html
    dist/
    LICENSE
```

`compose.yaml` 将静态文件只读挂载，限制内存和日志轮转；`nginx.conf` 为独立容器配置，8080 端口，健康检查路径 `/healthz`。静态资源不存在时返回 404，避免把 HTML 当作 JS；HTML 和构建资源均使用 no-cache 以便更新后重新验证。此次不替换仓库根目录的通用 Dockerfile／nginx.conf。

## review 通过后的操作清单

### 1. Windows 制作包（PowerShell）

在含上述提交的仓库执行，输出包放到仓库外，不打包源码、凭据或个人导图：

```powershell
cd D:\jk_file\mind-map
$SourceCommit = 'ff153e7182edb26cf71db8d7daaffea5bfcbb861'
git cat-file -e "$($SourceCommit):dist/js/app.js"
if ($LASTEXITCODE -ne 0) { throw '缺少指定构建提交' }
git archive --format=tar --output=../mind-map-app.tar $SourceCommit index.html dist LICENSE
if ($LASTEXITCODE -ne 0) { throw '打包失败' }
$Artifact = (Resolve-Path ../mind-map-app.tar).Path
$Digest = (Get-FileHash -Algorithm SHA256 -LiteralPath $Artifact).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($Artifact + '.sha256', $Digest + "  mind-map-app.tar`n", (New-Object Text.UTF8Encoding($false)))
```

新版本发布时，应先在隔离构建目录安装 `simple-mind-map` 和 `web` 的锁定依赖，运行 `npm run test:obsidian`、真实 XMind 测试，再用 `NODE_OPTIONS=--openssl-legacy-provider` 执行 Web 构建，提交构建产物并替换 SourceCommit。上一轮此版本已通过 92 项插件测试及两份真实文件（252 节点／12 图、415 节点／32 图）的保存重开测试。本轮未重新构建应用。

### 2. 服务器准备及上传（仅 review 后）

登录服务器，在 Bash 中检查并创建独立目录；若发现端口／目录冲突，停止后调整方案：

```bash
set -eu
ss -lnt | grep -E ':18088[[:space:]]' || true
docker ps -a --filter name=mind-map
# 上面若有冲突不要继续；首次部署应不存在下列目录。
test ! -e /home/portman/apps/mind-map
mkdir -p /home/portman/apps/mind-map/incoming /home/portman/apps/mind-map/releases
```

回 Windows PowerShell 上传（每条失败均停止）：

```powershell
scp ../mind-map-app.tar ../mind-map-app.tar.sha256 portman@192.168.50.16:/home/portman/apps/mind-map/incoming/
if ($LASTEXITCODE -ne 0) { throw '上传产物失败' }
scp ./doc/deploy-plan/compose.yaml ./doc/deploy-plan/nginx.conf portman@192.168.50.16:/home/portman/apps/mind-map/
if ($LASTEXITCODE -ne 0) { throw '上传配置失败' }
```

### 3. 服务器校验、锁定镜像、启动（Bash，仅 review 后）

```bash
set -eu
cd /home/portman/apps/mind-map
APP_REV=ff153e7182edb26cf71db8d7daaffea5bfcbb861
(cd incoming && sha256sum -c mind-map-app.tar.sha256)
test ! -e "releases/$APP_REV"
mkdir "releases/$APP_REV"
tar -xf incoming/mind-map-app.tar -C "releases/$APP_REV"
test -s "releases/$APP_REV/index.html"
test -s "releases/$APP_REV/dist/js/app.js"
chmod -R a+rX "releases/$APP_REV"
docker pull nginx:1.30.9-alpine
IMAGE_DIGEST=$(docker image inspect nginx:1.30.9-alpine --format '{{index .RepoDigests 0}}')
test -n "$IMAGE_DIGEST"
printf 'RELEASE_DIR=/home/portman/apps/mind-map/releases/%s\nNGINX_IMAGE=%s\n' "$APP_REV" "$IMAGE_DIGEST" > .env
docker compose -p mind-map config
# 以下命令才会创建临时配置校验容器，随后才启动服务。
docker compose -p mind-map run --rm --no-deps web nginx -t
docker compose -p mind-map up -d
docker compose -p mind-map ps
curl --fail http://127.0.0.1:18088/healthz
curl --fail -I http://127.0.0.1:18088/
docker compose -p mind-map logs --tail=50 web
```

启动后预计使用少量 CPU，内存上限 128 MiB（需按实际监控调整）。保留上传包、摘要、`.env` 和版本目录。失败时记录日志，不改动现有业务容器。

### 4. 访问与验收

Windows 另开终端，保持运行：

```powershell
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18088:127.0.0.1:18088 portman@192.168.50.16
```

浏览器打开 `http://localhost:18088/`，始终保持这一 origin。SSH 本地端口若占用，可另选端口，但会形成新的浏览器存储空间。停止隧道用 Ctrl+C，服务容器继续运行。

采用 localhost 是因为本地文件读写 API 需要安全上下文：[文件选择 API](https://developer.mozilla.org/en-US/docs/Web/API/Window/showOpenFilePicker)、[localhost 安全上下文](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts)。不要把 `http://192.168.50.16:18088` 作为本地文件模式的正式入口。多人直接访问应另行评审域名、HTTPS 证书、身份认证与网络边界，届时再调整监听和反向代理。

验收项目：

- Compose web 状态 healthy；`/healthz` 返回 ok；所有 JS/CSS 正常加载，缺失 `/dist/nonexistent.js` 应返回 404。
- Chrome/Edge 控制台 `window.isSecureContext` 为 true；导入、编辑、保存、新开标签页与重开文件正常。
- 导入原 artificial intelligence.xmind，检查 252 节点、12 图及 math function；导出 SMM，再导入核对。
- model build.xmind 核对 415 节点、32 图；多画布文件检查其他画布、根图片导出再导入。
- 验证文件模式可以选文件保存；缓存模式刷新后保持内容；导出副本可独立恢复。关闭 AI 功能，不将其不可用误判为静态部署失败。

## 更新、回退与停止

更新前：导出当前浏览器中的 SMM，备份服务器 `.env`、Compose 与 Nginx 配置；保留旧 releases 目录及镜像摘要。新版本使用新的目录，校验后只替换 `.env` 中 RELEASE_DIR（镜像升级才改 NGINX_IMAGE），执行 `docker compose -p mind-map up -d --force-recreate web`，再验收。

回退：恢复前一个已记录的 `.env` 和对应配置，执行同一条 `up -d --force-recreate web`；首次发布失败则 `docker compose -p mind-map down` 停止本项目。**不执行系统级 prune、不删除其他服务。** 回退网页不会回退浏览器里已编辑的数据，须用导出的 SMM 恢复。

日志：`docker compose -p mind-map logs --tail=100 web`。容器日志每份 10 MB、3 份；停止命令在上述项目目录执行。暂不删除旧版本，清理策略 review 后单独确认。

## 待你 review 的具体选项

1. 首期采用个人 SSH 隧道入口（localhost:18088），还是改为有域名与 HTTPS 的多人入口？本稿按前者准备。
2. 首期仅上线编辑／XMind 导入导出；AI 和共享知识库接口后续开发。
3. 发布上述固定应用提交；主机镜像拉取和兼容性测试在批准部署后进行。

确认本稿后再执行服务器写操作；本轮只有只读核查。
