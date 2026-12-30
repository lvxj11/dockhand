# 发布流程

1. 同步版本号：`api/openapi.yaml`、`fnos/dockhand/manifest`、`web/package.json`、`web/package-lock.json`、`web/src/layout/AppLayout.tsx`，以及文档中的版本示例。
2. 构建 fnOS 签名包：`./fnos/build.sh`（产物 `run/dockhand-x86.fpk`、`run/dockhand-arm.fpk`，详见 [fnos.md](fnos.md)）。
3. 提交版本变更并打 tag 推送：

```bash
git add -A && git commit -m "Release v0.2.7"
git tag -a v0.2.7 -m "v0.2.7"
git push --follow-tags
```

4. 等待 GitHub Actions（`.github/workflows/release.yml`）构建完成并创建对应 Release，上传以下文件：

- `dockhand-linux-amd64`（x86_64）
- `dockhand-linux-arm64`（ARM 64 位 / aarch64）
- `SHA256SUMS`

5. 将本地构建的两个 fnOS 签名包补充上传到 Release，并在开发者中心同一版本下分别上传 x86 / arm 包：

```bash
gh release upload v0.2.7 run/dockhand-x86.fpk run/dockhand-arm.fpk --clobber
```

二进制以 `CGO_ENABLED=0` 静态链接编译，不依赖 glibc/musl；`amd64` 和 `arm64` 均使用 Go 默认基线指令集（GOAMD64=v1 / GOARM64=v8.0），可在对应架构的任意 CPU 上运行，无需按微架构再拆分兼容版本。
