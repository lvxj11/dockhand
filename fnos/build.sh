#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v fnpack >/dev/null 2>&1; then
  echo "fnpack not found in PATH" >&2
  exit 1
fi

echo "==> build frontend"
(cd web && npm run build)

STAGE="$(mktemp -d)"
OUT="$(mktemp -d)"
trap 'rm -rf "$STAGE" "$OUT"' EXIT

# 包内含架构专用二进制，platform=all 不适用；按官方建议分别打包 x86 / arm。
build_platform() {
  local arch="$1" platform="$2"
  local stage="$STAGE/$platform"
  local out="$OUT/$platform"

  echo "==> build $arch ($platform)"
  mkdir -p "$stage" "$out"
  cp -a fnos/dockhand/. "$stage/"
  mkdir -p "$stage/wizard"

  CGO_ENABLED=0 GOOS=linux GOARCH="$arch" \
    go build -trimpath -ldflags="-s -w" -o "$stage/app/dockhand-linux-$arch" .
  chmod +x "$stage/app/dockhand-linux-$arch" "$stage/cmd/"*

  sed -i -E "s/^(platform[[:space:]]*=[[:space:]]*).*/\1$platform/" "$stage/manifest"

  echo "==> pack $platform fpk"
  (cd "$out" && fnpack build --directory "$stage")

  mkdir -p run
  cp "$out"/*.fpk "run/dockhand-$platform.fpk"
  echo "==> built run/dockhand-$platform.fpk"
}

build_platform amd64 x86
build_platform arm64 arm
