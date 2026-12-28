# dockhand

自用的 Docker 管理面板。直接调用本机 `docker` 命令行管理容器、堆栈、镜像、网络和存储卷，前端打包进单个可执行文件，无需额外部署。

## 功能

| 模块 | 说明 |
|---|---|
| 总览 | 容器/镜像/卷/网络计数、CPU/内存实时折线、磁盘占用、运行中容器资源 |
| 容器 | 列表、启停/重启/暂停/删除、新建、详情（概览/日志/统计/配置） |
| 堆栈 | 自动发现宿主机上的 compose 项目（不限目录），支持新建、编辑 compose 文件、up/down/start/stop/restart/pause/unpause/pull、服务状态、日志，列表页支持多选批量操作 |
| 镜像 | 列表、拉取、删除、清理、检查更新、更新所有镜像、详情（历史/打标签），标记未使用与本次已更新的镜像 |
| 网络 | 列表、创建（驱动/子网/IPv6/IPv6 子网/内部网络/macvlan·ipvlan 绑定网卡）、删除、清理、详情、容器接入/断开 |
| 存储卷 | 列表、创建/删除/清理、详情，标记未使用的存储卷 |
| 事件 | Docker 实时事件流 |
| 设置 | 面板与 Docker 连接信息 |

## 使用

从 [Releases](https://github.com/lvxj11/dockhand/releases) 下载对应架构的二进制（`dockhand-linux-amd64` 或 `dockhand-linux-arm64`），赋予执行权限后运行。运行需要本机可用的 `docker` 命令。

```bash
chmod +x dockhand-linux-amd64
./dockhand-linux-amd64
```

默认监听 `127.0.0.1:8080`。可在程序所在目录放置 `config.toml` 免参数启动，示例见 `config.example.toml`：

```toml
listen = "127.0.0.1:8080"
# 也可以写成本机所在网段，自动绑定该网段内的本机网卡地址：
# listen = "192.168.56.0/24:8080"
stacks_dir = "stacks"
```

`listen` 的主机部分支持 IP、主机名或 CIDR 网段（如 `192.168.56.0/24:8080`）；写网段时会解析为本机在该网段内的网卡地址再监听，找不到匹配地址则启动失败。有配置文件后可直接 `./dockhand-linux-amd64` 启动。

命令行参数优先于配置文件：

| 参数 | 默认值 | 说明 |
|---|---|---|
| `-config` | `<程序目录>/config.toml` | 配置文件路径；显式指定但不存在时报错 |
| `-listen` | 配置文件或 `127.0.0.1:8080` | 监听地址；局域网访问用 `0.0.0.0:8080` |
| `-stacks-dir` | 配置文件或 `stacks` | 面板新建堆栈的存放目录（`<dir>/<name>/compose.yaml`）；已有堆栈不限于此目录 |

> 当前无登录认证，默认只监听本机；对外暴露前请自行加认证或限制网络。

## 文档

- [开发说明](docs/development.md)
- [发布流程](docs/release.md)
- [fnOS 离线包](docs/fnos.md)
