# 开发说明

## 技术栈

- 后端：Go 标准库 `net/http` + TOML 配置 + OpenAPI 契约（`api/openapi.yaml`）+ SSE
- 前端：Vite + React + TypeScript + antd 6 + TanStack Query + @ant-design/charts
- 产物：`web/dist` 经 `//go:embed` 打进 Go 二进制

## 目录结构

```
main.go                  入口：embed 前端、加载配置与参数、启动 HTTP 服务
internal/config/         TOML 配置加载（listen、stacks_dir）
api/openapi.yaml         API 契约（前端类型由此生成）
internal/docker/         docker CLI 封装，按模块拆文件（containers/images/networks/volumes/system/registry）
internal/stacks/         compose 堆栈管理（docker compose ls 发现 + 受管目录）
internal/web/            HTTP handler + SSE，按模块拆文件
web/                     前端工程（src/api、src/pages、src/components、src/hooks）
docs/                    项目文档（开发、发布、antd 离线参考）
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
- SSE 三类用途：持续流（容器日志/统计、堆栈日志、全局事件）、长任务进度（镜像 pull / pull-all / prune、存储卷 prune、compose 动作）
- 修改 antd 代码前可用 `antd info <组件>` 查询 API，改完跑 `antd lint ./src`
- 数据不落库：Docker 状态实时查询，面板配置来自 `config.toml` / 命令行参数

## 镜像更新检查

- `internal/docker/registry.go` 直接调用镜像仓库 HTTP API 查询 manifest/index 摘要（`Docker-Content-Digest`，缺失时对响应体算 sha256），与本地 `RepoDigests` 中 `@` 后的摘要比较；仓库返回的摘要与 Docker 写入 `RepoDigests` 的摘要口径一致（多架构为 index 摘要），避免按平台摘要比较导致误报。
- 仓库认证优先读取 `DOCKER_CONFIG` 或 `~/.docker/config.json` 的 `auths`，401 时按 `Www-Authenticate: Bearer` 获取 token 重试；暂不支持 `credsStore` / `credHelpers`，这类仓库会返回 `unknown`。
- 本地镜像没有 `RepoDigests` 时直接判定 `local`，不发网络请求；`pull-all` 同样跳过本地镜像，通过拉取前后 `docker image inspect` 的 ID 判断本次是否更新，并以 SSE `updated` 事件返回 `{ updated, failed }`。
- 检查接口对镜像引用做 4 路并发，单个请求有 5s（docker inspect）/ 15s（仓库 HTTP）超时。
