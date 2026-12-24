# dockhand

自用的 Docker 管理面板。后端直接封装 `docker` 命令行（argv 白名单，不走 Docker API），前端按 Docker 命令的功能模块划分页面；最终打包为单个可执行文件。

## 技术栈

- 后端：Go 标准库 `net/http` + TOML 配置 + OpenAPI 契约（`api/openapi.yaml`）+ SSE
- 前端：Vite + React + TypeScript + antd 6 + TanStack Query + @ant-design/charts
- 产物：`web/dist` 经 `//go:embed` 打进 Go 二进制

## 功能模块

| 模块 | 路由 | 说明 |
|---|---|---|
| 总览 | `/` | 监控面板：容器/镜像/卷/网络计数、CPU/内存实时折线、磁盘占用、运行中容器资源 |
| 容器 | `/containers` | 列表、启停/重启/暂停/删除、新建、详情（概览/日志/统计/配置） |
| 堆栈 | `/stacks` | compose 堆栈：通过 `docker compose ls` 发现宿主机上所有堆栈（不限目录），支持新建、编辑 compose 文件、up/down/start/stop/restart/pause/unpause/pull、服务状态、日志；列表页支持多选批量操作 |
| 镜像 | `/images` | 列表、拉取（SSE 进度）、删除、清理、详情（历史/打标签） |
| 网络 | `/networks` | 列表、创建/删除/清理、详情（接入/断开容器） |
| 存储卷 | `/volumes` | 列表、创建/删除/清理、详情 |
| 事件 | `/events` | `docker events` 实时事件流 |
| 设置 | `/settings` | 面板与 Docker 连接信息 |

## 目录结构

```
main.go                  入口：embed 前端、加载配置与参数、启动 HTTP 服务
internal/config/         TOML 配置加载（listen、stacks_dir）
api/openapi.yaml         API 契约（前端类型由此生成）
internal/docker/         docker CLI 封装，按模块拆文件（containers/images/networks/volumes/system）
internal/stacks/         compose 堆栈管理（docker compose ls 发现 + 受管目录）
internal/web/            HTTP handler + SSE，按模块拆文件
web/                     前端工程（src/api、src/pages、src/components、src/hooks）
docs/antd/               antd 离线参考文档（llms.txt、design.md）
run/                     构建产物与运行数据（已 gitignore）
```

## 构建与运行

```bash
make build    # 构建前端并编译出 run/dockhand
make run      # 构建并启动，堆栈目录在 run/ 下
```

配置文件：默认读取**程序所在目录**下的 `config.toml`（不存在则忽略），示例见 `config.example.toml`：

```toml
listen = "127.0.0.1:8080"
# 也可以写成本机所在网段，自动绑定该网段内的本机网卡地址：
# listen = "192.168.56.0/24:8080"
stacks_dir = "stacks"
```

`listen` 的主机部分支持 IP、主机名或 CIDR 网段（如 `192.168.56.0/24:8080`）；写网段时会解析为本机在该网段内的网卡地址再监听，找不到匹配地址则启动失败。

有配置文件后可直接 `./dockhand` 免参数启动。命令行参数优先于配置文件：

| 参数 | 默认值 | 说明 |
|---|---|---|
| `-config` | `<程序目录>/config.toml` | 配置文件路径；显式指定但不存在时报错 |
| `-listen` | 配置文件或 `127.0.0.1:8080` | 监听地址；局域网访问用 `0.0.0.0:8080` |
| `-stacks-dir` | 配置文件或 `stacks` | 面板新建堆栈的存放目录（`<dir>/<name>/compose.yaml`）；已有堆栈不限于此目录 |

开发模式（两个终端）：

```bash
make dev-api   # Go 服务 :8080
make dev-web   # Vite 开发服务器，代理 /api 到 :8080
```

修改接口时：先改 `api/openapi.yaml`，再执行 `make gen` 重新生成前端类型。

## 发布

```bash
git tag -a v0.1.1 -m "v0.1.1"
git push origin v0.1.1
```

推送 `v*` tag 后，GitHub Actions（`.github/workflows/release.yml`）会构建前端、交叉编译并创建对应 Release，上传以下文件：

- `dockhand-linux-amd64`（x86_64）
- `dockhand-linux-arm64`（ARM 64 位 / aarch64）
- `SHA256SUMS`

二进制以 `CGO_ENABLED=0` 静态链接编译，不依赖 glibc/musl；`amd64` 和 `arm64` 均使用 Go 默认基线指令集（GOAMD64=v1 / GOARM64=v8.0），可在对应架构的任意 CPU 上运行，无需按微架构再拆分兼容版本。

## 约定

- 所有 docker 操作通过 argv 数组执行，不经过 shell；参数做格式校验，拒绝 `-` 开头的标识
- SSE 三类用途：持续流（容器日志/统计、堆栈日志、全局事件）、长任务进度（pull、prune、compose 动作）
- 修改 antd 代码前可用 `antd info <组件>` 查询 API，改完跑 `antd lint ./src`
- 当前无登录认证，默认只监听本机；对外暴露前请自行加认证或限制网络
