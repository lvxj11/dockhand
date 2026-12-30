# fnOS 离线包（fpk）

仓库内 `fnos/` 是飞牛 fnOS 原生应用的打包目录。包内含架构专用二进制，按官方建议分别打包为 `platform=x86` 和 `platform=arm` 的签名包，产物为 `run/dockhand-x86.fpk` 与 `run/dockhand-arm.fpk`。

```bash
./fnos/build.sh
# 依赖：fnpack（https://developer.fnnas.com/docs/cli/fnpack/）、Go、Node.js、已导入的开发者证书
```

签名使用 `fnpack` 本地已导入的证书（`fnpack cert status` 应为 ready）；开发者中心一次提交可上传多个平台包。

- **统一网关接入**：`app/ui/config` 声明 `gatewayPrefix=/app/io-github-lvxj11-dockhand`、`gatewaySocket=app.sock`，桌面入口仍是 `iframe`，地址为飞牛域名下的 `/app/io-github-lvxj11-dockhand`。应用不监听 TCP 端口（`manifest` 不声明 `service_port`），`cmd/main` 以 `-gateway -listen unix:${TRIM_APPDEST}/app.sock` 启动；需要飞牛 fnOS `1.1.3100` 及以上（`manifest` 已声明 `os_min_version`）。网关路径不能含点号，因此由注册包名 `io.github.lvxj11.dockhand` 把点换成连字符。
- **认证**：由飞牛网关先校验 NAS 登录态，并把 `X-Trim-Userid` / `X-Trim-Isadmin` / `X-Trim-Username` 转发给应用；dockhand 跳过面板自身的密码登录，只接受 `X-Trim-Isadmin: true` 的管理员请求（入口配置 `allUsers=false`，后端再校验一次，非管理员返回 403）。
- **打包内容**：`manifest`（`appname=io.github.lvxj11.dockhand`、`version=0.2.6`，各包 `platform=x86` / `arm`）、`cmd/main` 生命周期脚本、`config/privilege`、`config/resource`、`app/ui` 入口与图标，以及对应架构的单个静态二进制（`app/dockhand-linux-amd64` 或 `app/dockhand-linux-arm64`，运行时按 `uname -m` 选择）。
- **运行身份**：`run-as=package`，通过 `join-groups: ["docker"]` 让包用户 `dockhand` 加入 `docker` 组，以访问 `/var/run/docker.sock`。长期进程不再以 root 运行。
- **目录权限**：包用户只能读写共享目录 `dockhand/stacks`、应用数据目录以及在 fnOS 应用设置中授权的目录。引用宿主机其他目录的 compose 堆栈前，需要先在应用设置里授权该目录；未授权目录会读取失败。
- **数据目录**：面板新建的堆栈保存到共享目录 `dockhand/stacks`（由 `config/resource` 创建，运行时取 `TRIM_DATA_SHARE_PATHS`）；日志与 pid 在 `TRIM_PKGVAR`，网关 Socket 在 `${TRIM_APPDEST}/app.sock`。
- **注意**：统一网关入口只对管理员开放，且不再暴露独立端口；Linux 下系统需已安装/启用 Docker（含 `docker compose` 插件）。若需在非飞牛环境使用或直接通过端口访问，请使用 Release 中的独立二进制（独立二进制需要配置面板登录密码）。
