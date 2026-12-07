# 备份与恢复

1. Postgres：每日 `pg_dump`；保留策略默认 7/30 天
2. MinIO：开启版本；对象 key 前缀 `/{tenant_id}/`
3. `MASTER_KEY` 离线保管；无 key 则连接器密文不可恢复
4. 恢复顺序：PG → MinIO → 校验 `.env` → 起 Compose → smoke：登录/配对/发消息
