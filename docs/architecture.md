# NativeOffice 架构

## 三链路

1. **HTTP 写路径**：发消息、审批、任务变更一律先打 API（鉴权、落库、策略）。
2. **WSS 人端订阅**：客户端只收事件，不直打 bot。
3. **WSS Agent 通道**：网关持有插件连接；API/NATS 指示投递；回流经 API 落库再扇出。

## 层级

`Tenant → Organization → Space → Project`

## 关键服务

| 服务 | 职责 |
|---|---|
| api | Fastify 业务 API |
| gateway | Go WS 投递与订阅 |
| worker-automation | 状态/Webhook/Cron 自动化 |
| worker-scheduler | 超级智能体拆派盯汇 |
| worker-jobs | 审批过期、outbox、邮件、推送 |

冲突优先级以产品设计方案 §24 > §19 为准。
