# 开发说明

## 技术栈

- 后端：Go 标准库 `net/http` + TOML 配置 + OpenAPI 契约（`api/openapi.yaml`）+ SSE
- 前端：Vite + React + TypeScript + antd 6 + TanStack Query + @ant-design/charts
- 产物：`web/dist` 经 `//go:embed` 打进 Go 二进制

## 目录结构

```
main.go                  入口：embed 前端、加载配置与参数、启动 HTTP 服务
internal/config/         TOML 配置加载（listen、stacks_dir、单用户认证）
internal/auth/           单用户密码哈希（PBKDF2-HMAC-SHA256）
api/openapi.yaml         API 契约（前端类型由此生成）
internal/docker/         docker CLI 封装，按模块拆文件（containers/images/networks/volumes/system/registry）
internal/stacks/         compose 堆栈管理（docker compose ls 发现 + 受管目录）
internal/web/            HTTP handler + SSE，按模块拆文件
web/                     前端工程（src/api、src/pages、src/components、src/hooks）
docs/                    项目文档（功能、配置、fnOS、开发、发布、antd 离线参考）
run/                     构建产物与运行数据（已 gitignore）
```

## 构建与运行

```bash
make build    # 构建前端并编译出 run/dockhand
make run      # 构建并启动，堆栈目录在 run/ 下
```

开发模式（两个终端）：

```bash
make dev-api   # Go 服务 :8080
make dev-web   # Vite 开发服务器，代理 /api 到 :8080
```

修改接口时：先改 `api/openapi.yaml`，再执行 `make gen` 重新生成前端类型。

## 约定

- 所有 docker 操作通过 argv 数组执行，不经过 shell；参数做格式校验，拒绝 `-` 开头的标识
- 存储卷创建通过 `--opt key=value` 传入选项（`options` map，按键排序）；前端提供 local/bind/NFS/CIFS/tmpfs/块设备预设，NFS/SMB 版本和文件系统类型用下拉选择，另有“自定义”模式可手动输入完整 `--opt key=value` 参数（支持空格分隔或每行一个）
- SSE 三类用途：持续流（容器日志/统计、堆栈日志、全局事件）、长任务进度（镜像 pull / pull-all / prune、存储卷 prune、compose 动作）
- 修改 antd 代码前可用 `antd info <组件>` 查询 API，改完跑 `antd lint ./src`
- 数据不落库：Docker 状态实时查询，面板配置来自 `config.toml` / 命令行参数
- 堆栈两种新建来源：`POST /api/stacks` 写受管目录 `<stacks-dir>/<name>/compose.yaml`；`POST /api/stacks/reference` 在受管目录写入 `.dockhand-ref` 指向宿主机已有 compose 文件，直接引用原目录（`referenced=true`，删除时只移除引用不删原文件）。文件浏览与导入通过 `/api/fs/list`、`/api/fs/read`，仅列出/读取 `.yaml`/`.yml` 文件。

## 认证与网关模式

- 独立运行：`internal/web/auth.go` 提供单用户登录（`/api/auth/status|login|logout|setup`）。密码用 `internal/auth` 的 PBKDF2-HMAC-SHA256 哈希校验（或明文配置常量时间比较），登录后下发 HttpOnly + SameSite=Lax 的 HMAC 签名 Cookie，有效期 30 天（服务重启后内存密钥重新生成，需重新登录）。
- 首次初始化：配置中没有 `auth_password_hash` / `auth_password` 时进入 setup 模式；除 `/api/auth/status`、`/api/auth/setup` 等公开路径外，API 返回 403。`POST /api/auth/setup` 加互斥锁只允许成功一次，密码哈希通过 `config.SaveAuth` 写入 `config.toml`（权限 0600），同时签发会话并关闭初始化入口。
- 登录限流：`internal/web/login_limit.go` 按客户端 IP（`RemoteAddr`）记录尝试；连续失败 3 次触发分级禁用（5 分钟 → 15 分钟 → 30 分钟 → 1 小时，成功登录或 24 小时未再触发重置），每分钟最多 10 次登录请求；另设全局失败计数（5 分钟内累计 10 次失败则所有 IP 冷却 5 分钟），超限返回 429 + `Retry-After`。密码校验用容量为 2 的信号量限制全局并发，排队超过 2 秒返回 429；失败登录通过标准日志记录来源 IP 与尝试的用户名（不记录密码）。
- 来源白名单：`allowed_ips` / `-allowed-ips` 解析为 `netip.Prefix` 列表（支持单 IP 与 CIDR），独立模式在认证中间件最外层校验来源 IP，未命中返回 403；网关模式跳过该校验。
- 飞牛统一网关模式（`-gateway`）：只允许 `unix:/path` 监听；跳过面板密码，要求每个请求带 `X-Trim-Isadmin: true`，否则返回 403；服务挂在 `/app/io-github-lvxj11-dockhand` 前缀下，外层中间件剥离前缀后交给根路径的 API/SPA。
- 网关模式下服务端在 `index.html` 中注入 `<base href="/app/io-github-lvxj11-dockhand/">` 与 `<meta name="dockhand-base" content="/app/io-github-lvxj11-dockhand">`；前端 `withBase()` 给 API/SSE 请求加前缀，`BrowserRouter` 使用同一前缀作为 basename。Vite 使用 `base: './'`，资源路径为相对路径，同一份构建同时支持根路径与网关前缀。

## 镜像更新检查

- `internal/docker/registry.go` 直接调用镜像仓库 HTTP API 查询 manifest/index 摘要（`Docker-Content-Digest`，缺失时对响应体算 sha256），与本地 `RepoDigests` 中 `@` 后的摘要比较；仓库返回的摘要与 Docker 写入 `RepoDigests` 的摘要口径一致（多架构为 index 摘要），避免按平台摘要比较导致误报。
- 仓库认证优先读取 `DOCKER_CONFIG` 或 `~/.docker/config.json` 的 `auths`，401 时按 `Www-Authenticate: Bearer` 获取 token 重试；暂不支持 `credsStore` / `credHelpers`，这类仓库会返回 `unknown`。
- 本地镜像没有 `RepoDigests` 时直接判定 `local`，不发网络请求；`pull-all` 同样跳过本地镜像，通过拉取前后 `docker image inspect` 的 ID 判断本次是否更新，并以 SSE `updated` 事件返回 `{ updated, failed }`。
- 检查接口对镜像引用做 4 路并发，单个请求有 5s（docker inspect）/ 15s（仓库 HTTP）超时。
