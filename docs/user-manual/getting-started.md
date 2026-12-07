# NativeOffice 入门手册

本手册面向首次在本机或私有化环境部署 NativeOffice 的工程师，按顺序完成依赖、迁移、引导、Hermes 配对与日常使用。

## 1. 安装依赖

1. 安装 **Node.js 20+** 与 **pnpm 10**（`corepack enable` 后 `corepack prepare pnpm@10.33.0 --activate`）。
2. 在仓库根目录执行：
   ```bash
   pnpm install
   ```
3. 准备基础设施：PostgreSQL、Redis、NATS、MinIO（S3 兼容）。可使用 `deploy/docker-compose.yml`，或参阅 [scripts/dev-deps.md](../../scripts/dev-deps.md) 在无 Docker 环境下安装。

## 2. 环境变量

1. 复制 `deploy/env.example` 为仓库根目录 `.env`（或各 app 可读的路径）。
2. 至少修改：
   - `JWT_SECRET` / `JWT_REFRESH_SECRET`（≥16 字符）
   - `MASTER_KEY`（≥32 字符，用于加密 Connector 配置）
   - `DATABASE_URL`（PostgreSQL 连接串）
3. 推送联调（可选）：在 worker 环境配置 `FCM_SERVER_KEY`；APNS 需 `APNS_KEY_ID`、`APNS_TEAM_ID`、`APNS_PRIVATE_KEY`。

## 3. 数据库迁移

```bash
pnpm --filter @nativeoffice/api db:migrate
```

确认 PostgreSQL 已启动且 `DATABASE_URL` 正确。

## 4. 启动服务

典型开发顺序：

```bash
pnpm --filter @nativeoffice/api dev
pnpm --filter @nativeoffice/gateway dev   # WebSocket / 会话网关
pnpm --filter @nativeoffice/worker-jobs dev
pnpm --filter @nativeoffice/web dev       # 前端
```

API 默认 `http://localhost:8080`，健康检查：`GET /healthz`。

## 5. Bootstrap（首任管理员）

1. 查询状态：`GET /api/v1/bootstrap/status` → `{ "needsBootstrap": true }` 表示尚未初始化。
2. 打开 Web 引导页，或调用：
   ```http
   POST /api/v1/bootstrap
   Content-Type: application/json

   {
     "orgName": "示例组织",
     "email": "admin@example.com",
     "password": "your-secure-password",
     "displayName": "管理员"
   }
   ```
3. 使用返回的访问令牌登录 Web。

也可用根目录脚本快速探测：

```bash
node scripts/smoke.mjs
node scripts/smoke-e2e.mjs
node scripts/smoke-chat.mjs   # 含 Hermes bridge 真回复
node scripts/accept.mjs       # 健康检查 + e2e + chat 一键验收
```

图示验收项见 [acceptance.md](./acceptance.md)。

## 6. 配对 Hermes（本机 Bridge）

1. 在 Web「通讯录」创建 **Hermes** 类型智能体，复制一次性 `bot_id` / `bot_key` 与安装命令。
2. 本机启动 bridge（开发态）：

```bash
set NATIVEOFFICE_WS_URL=ws://127.0.0.1:8090/ws
set NATIVEOFFICE_BOT_ID=bot_xxx
set NATIVEOFFICE_BOT_KEY=key_xxx
set HERMES_REPLY_MODE=echo
node plugins/hermes/dist/bridge.js
```

3. 通讯录显示「在线」后，点「发消息」进入 `agent_dm`；发送文本应收到流式/最终回复（无需刷新，Web 已接 `/ws`）。
4. 若本机已安装 Hermes CLI，可设 `HERMES_BIN` 与 `HERMES_FORCE_CLI=1`；或配置 `HERMES_LLM_BASE_URL` + `HERMES_LLM_API_KEY` 走真实模型。
5. 含删除意图的消息会走审批流。

## 7. 聊天与审批

1. 在协作台或会话 API 发送消息；Hermes 经网关回传流式结果。
2. 当策略命中高风险规则时，系统创建 **审批** 单；在 Web「审批」页或通过 API 批准/拒绝。
3. 审批结果经 NATS 通知智能体继续或中止执行。

## 8. 空间与模板

1. 创建 **Space（产研空间）**，用于任务看板、文件与集成配置。
2. 在空间设置中 **安装空间模板**（如产研默认模板），自动生成 backlog 列与示例任务。
3. 可为空间绑定 Connector（飞书、Apifox、Git、Webhook）：
   - `GET /api/v1/connectors` 可查看脱敏后的 `metadata`（如掩码后的 `appId`）。
   - 飞书事件请使用 `POST /api/v1/integrations/feishu/event`（支持 `url_verification`）；Connector 需配置 `spaceId` 才会自动创建 backlog 任务。

## 9. 设备推送（可选）

移动端或桌面注册推送端点：

```http
POST /api/v1/me/notification-endpoints
Authorization: Bearer <token>
Content-Type: application/json

{ "platform": "fcm", "token": "<device-token>" }
```

`worker-jobs` 消费 `no.notify.push`：Web/Desktop 走 Redis 频道；FCM 在配置密钥后走 legacy HTTP 发送，否则记为 `simulated`。

## 10. 桌面 / 移动端

- Desktop（Tauri）：[apps/desktop/README.md](../../apps/desktop/README.md)
- Mobile（Flutter）：`apps/mobile` 已含登录、消息、通讯录、审批、空间页；安装 Flutter SDK 后 `cd apps/mobile && flutter pub get && flutter run`

## 11. 下一步

- 验收清单：[acceptance.md](./acceptance.md)
- 私有化清单：[docs/runbooks/private-deploy.md](../runbooks/private-deploy.md)
- 无 Docker 依赖：[scripts/dev-deps.md](../../scripts/dev-deps.md)
- Apifox：`POST /api/v1/integrations/apifox/sync-hint` 取 Playbook；`POST /api/v1/integrations/apifox/ingest-result` 写入失败用例任务
- 飞书出站：`POST /api/v1/integrations/feishu/send-message`（需 connector 内 appId/appSecret）