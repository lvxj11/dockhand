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

cp -a fnos/dockhand/. "$STAGE/"
mkdir -p "$STAGE/wizard"

echo "==> build linux/amd64"
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
  go build -trimpath -ldflags="-s -w" -o "$STAGE/app/dockhand-linux-amd64" .
echo "==> build linux/arm64"
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 \
  go build -trimpath -ldflags="-s -w" -o "$STAGE/app/dockhand-linux-arm64" .
chmod +x "$STAGE/app/"dockhand-linux-* "$STAGE/cmd/"*

echo "==> pack fpk"
(cd "$OUT" && fnpack build --nosign --directory "$STAGE")

mkdir -p run
cp "$OUT/dockhand.fpk" run/dockhand.fpk
echo "==> built run/dockhand.fpk"
