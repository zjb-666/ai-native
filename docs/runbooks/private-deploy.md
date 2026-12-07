# 私有化部署清单

1. 复制 `deploy/env.example` → `.env`，填写 JWT/MASTER_KEY/SMTP/域名
2. `docker compose -f deploy/docker-compose.yml --profile dev up -d`
3. `pnpm --filter @nativeoffice/api db:migrate`
4. 打开 Web，走首任管理员向导
5. 创建 Hermes 智能体，本机启动 `plugins/hermes` bridge
6. Smoke：发消息 → 审批 → 空间安装模板 → 调度拆派

空气间隙：关闭 updater，导入企业 CA，`CA_BUNDLE_PATH` 配给插件。
