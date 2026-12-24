# 发布流程

```bash
git tag -a v0.1.1 -m "v0.1.1"
git push origin v0.1.1
```

推送 `v*` tag 后，GitHub Actions（`.github/workflows/release.yml`）会构建前端、交叉编译并创建对应 Release，上传以下文件：

- `dockhand-linux-amd64`（x86_64）
- `dockhand-linux-arm64`（ARM 64 位 / aarch64）
- `SHA256SUMS`

二进制以 `CGO_ENABLED=0` 静态链接编译，不依赖 glibc/musl；`amd64` 和 `arm64` 均使用 Go 默认基线指令集（GOAMD64=v1 / GOARM64=v8.0），可在对应架构的任意 CPU 上运行，无需按微架构再拆分兼容版本。
