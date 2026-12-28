# fnOS 离线包（fpk）

仓库内 `fnos/` 是飞牛 fnOS 原生应用的打包目录，产物为 `run/dockhand.fpk`（未签名，用于本地离线安装）。

```bash
./fnos/build.sh
# 依赖：fnpack（https://developer.fnnas.com/docs/cli/fnpack/）、Go、Node.js
```

- **打包内容**：`manifest`（`appname=dockhand`、`version=0.1.4`、`platform=all`）、`cmd/main` 生命周期脚本、`config/privilege`、`config/resource`、`app/ui` 入口与图标、`app/dockhand-linux-amd64` / `app/dockhand-linux-arm64` 两个静态二进制（运行时按 `uname -m` 选择）。
- **访问方式**：端口服务 `28467`（`service_port=28467`），桌面入口为 iframe，仅管理员可见（`allUsers=false` + `accessPerm=readonly`）。
- **运行身份**：`run-as=root`。dockhand 需要访问宿主机 Docker socket、执行 `docker` / `docker compose` 命令并读写任意目录下的 compose 文件，包用户权限不足；同时本包为离线自用包，不用于上架。
- **数据目录**：面板新建的堆栈保存到共享目录 `dockhand/stacks`（由 `config/resource` 创建，运行时取 `TRIM_DATA_SHARE_PATHS`）；日志与 pid 在 `TRIM_PKGVAR`。
- **注意**：dockhand 自身无登录认证，端口 28467 会监听 `0.0.0.0`；请仅在可信内网使用，不要映射到公网，对外暴露前需自行加认证或防火墙限制。Linux 下系统需已安装/启用 Docker（含 `docker compose` 插件）。
