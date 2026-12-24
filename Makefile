.PHONY: web gen build run dev-api dev-web

# 前端类型由 api/openapi.yaml 生成
gen:
	cd web && npm run gen:api

web:
	cd web && npm install && npm run build

# 构建产物与测试运行数据统一放在 run/（已 gitignore）
build: web
	mkdir -p run
	go build -o run/dockhand .

run: build
	./run/dockhand -db run/dockhand.db -stacks-dir run/stacks

# 开发：两个终端分别运行
dev-api:
	go run . -listen 127.0.0.1:8080 -db run/dockhand.db -stacks-dir run/stacks

dev-web:
	cd web && npm run dev
