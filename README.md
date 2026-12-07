# NativeOffice

人担责，Agent 干活 —— 协作台（IM + 审批）与产研空间（任务 / 自动化 / Skill）一体平台。

## 技术栈

- API: Fastify + Drizzle + PostgreSQL
- Gateway: Go WebSocket
- Workers: NATS JetStream (automation / scheduler / jobs)
- Web: Vue 3；Desktop: Tauri 2；Mobile: Flutter
- Deploy: Docker Compose（私有化优先，schema 预留多租户）

## 快速开始

```bash
pnpm install
cp deploy/env.example .env
# 启动依赖后：
pnpm --filter @nativeoffice/api db:migrate
pnpm dev
```

详见 [docs/architecture.md](docs/architecture.md) 与 [docs/user-manual](docs/user-manual)。
