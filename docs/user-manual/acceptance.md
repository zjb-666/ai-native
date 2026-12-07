# NativeOffice 验收清单

用于判断「真链路」是否打通，而不是仅有模块脚手架。

## 前置

- PostgreSQL / Redis / NATS 已启动（无 Docker 可用 `scripts/start-deps.ps1` + embedded PG）
- API `:8080`、Gateway `:8090` 已启动
- 已执行 `pnpm --filter @nativeoffice/api db:migrate`

## 一键验收

```bash
node scripts/accept.mjs
```

期望输出末尾为 `ACCEPT OK`，且中间出现 `REPLY_OK`。

也可分步：

```bash
node scripts/smoke-e2e.mjs   # bootstrap / agent / space / template
node scripts/smoke-chat.mjs  # Hermes bridge 在线 → 用户消息 → 智能体回复落库
```

## 手工核对（Web）

| 项 | 操作 | 通过标准 |
| --- | --- | --- |
| 引导登录 | 打开 Web，完成 bootstrap 或登录 | 进入协作台 |
| WS 实时 | 打开会话，另开 Hermes bridge，发消息 | 无需刷新看到流式/最终回复 |
| @ 派活 | 群会话输入 `@智能体名 任务` | 请求带 `mentionAgentIds`，智能体被派活 |
| 审批 | 发送含删除意图的消息 | 出现审批单，批准/拒绝后 bridge 继续 |
| 空间模板 | 安装 `requirement_full` | backlog 有示例任务 |
| 飞书 | 配置 connector 后 `url_verification` | 返回 challenge；消息事件可建任务 |
| Apifox | `POST /api/v1/integrations/apifox/ingest-result` | 失败用例写入空间 backlog |
| 推送 | 注册 `notification-endpoints` 后触发审批 | `notification_log` 有记录（无密钥则为 simulated） |

## 客户端

| 端 | 说明 |
| --- | --- |
| Web | `pnpm --filter @nativeoffice/web dev`（`/ws` 代理到 Gateway） |
| Desktop | 需 Rust + `cargo tauri`，见 `apps/desktop/README.md` |
| Mobile | Flutter 工程含消息/通讯录/审批/空间页；本机需安装 Flutter SDK 后 `flutter run` |

## 已知诚实边界

- Hermes 默认 `HERMES_REPLY_MODE=auto`：无本机 Hermes CLI / LLM 密钥时走智能 echo，保证闭环可测
- 真实 FCM/APNs 需配置 `FCM_SERVER_KEY` 或 APNS 密钥；否则记 `simulated`
- 飞书发消息需 connector 内真实 `appId`/`appSecret`
