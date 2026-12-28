# dockhand

自用的 Docker 管理面板。直接调用本机 `docker` 命令行管理容器、堆栈、镜像、网络、存储卷和事件，前端打包进单个可执行文件，无需额外部署。

## 使用

从 [Releases](https://github.com/lvxj11/dockhand/releases) 下载对应架构的二进制（`dockhand-linux-amd64` 或 `dockhand-linux-arm64`），赋予执行权限后运行。运行需要本机可用的 `docker` 命令。

```bash
chmod +x dockhand-linux-amd64
./dockhand-linux-amd64
```

默认监听 `0.0.0.0:8080`。首次打开页面会进入初始化界面，设置管理员用户名和密码后即可登录；凭据会写入程序目录的 `config.toml`（权限 0600），之后重启直接使用该配置。也可以在启动前手工写好配置，完整示例见 `config.example.toml`：

```toml
listen = "0.0.0.0:8080"
stacks_dir = "stacks"

auth_user = "admin"
auth_password_hash = "pbkdf2-sha256$600000$..."
# 或：auth_password = "change-me"
```

如需预先在配置里写密码哈希，可生成：

```bash
read -rs -p "密码: " PW && printf '%s' "$PW" | ./dockhand-linux-amd64 -hash-password
```

> 默认监听 `0.0.0.0:8080`，初始化完成前任何能访问该地址的人都可以设置管理员密码，请尽快完成初始化并仅在可信内网使用。

飞牛 fnOS 用户可安装离线包，通过统一网关以 NAS 管理员身份访问，详见 [fnOS 离线包](docs/fnos.md)。

## 文档

- [功能说明](docs/features.md)
- [配置与认证](docs/configuration.md)
- [fnOS 离线包](docs/fnos.md)
- [开发说明](docs/development.md)
- [发布流程](docs/release.md)

## 许可证

[MIT](LICENSE)
