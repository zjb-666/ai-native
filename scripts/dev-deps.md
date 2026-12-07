# 开发依赖（无 Docker）

在无法使用 Docker 时，可在 Windows 上通过 **winget**、官方安装包或独立二进制启动 PostgreSQL、Redis、NATS、MinIO。端口需与 `.env` / `deploy/env.example` 一致。

## PostgreSQL

**winget（示例）：**

```powershell
winget install PostgreSQL.PostgreSQL.16
```

安装后创建数据库与用户：

```sql
CREATE USER nativeoffice WITH PASSWORD 'nativeoffice';
CREATE DATABASE nativeoffice OWNER nativeoffice;
```

连接串：`postgres://nativeoffice:nativeoffice@localhost:5432/nativeoffice`

## Redis

**winget：**

```powershell
winget install Redis.Redis
```

或 [Memurai](https://www.memurai.com/)（Windows 友好）。默认 `redis://localhost:6379`。

启动后可用 `redis-cli ping` 验证。

## NATS

1. 从 [NATS 发布页](https://github.com/nats-io/nats-server/releases) 下载 `nats-server-v*-windows-amd64.zip`。
2. 解压并将目录加入 `PATH`。
3. 运行：

```powershell
nats-server -js
```

默认 `nats://localhost:4222`（JetStream 可由 `-js` 启用）。

## MinIO（S3 兼容）

**winget：**

```powershell
winget install MinIO.MinIO
```

或下载 [minio.exe](https://min.io/download)，在新终端：

```powershell
$env:MINIO_ROOT_USER="minioadmin"
$env:MINIO_ROOT_PASSWORD="minioadmin"
minio server C:\minio-data --address ":9000" --console-address ":9001"
```

`.env` 中：

```
S3_ENDPOINT=http://localhost:9000
S3_ACCESS_KEY=minioadmin
S3_SECRET_KEY=minioadmin
S3_BUCKET=nativeoffice
```

API 启动时会尝试创建 bucket；也可在 MinIO Console（`:9001`）手动创建。

## 验证顺序

1. 各服务监听对应端口。
2. `pnpm --filter @nativeoffice/api db:migrate`
3. `pnpm --filter @nativeoffice/api dev`
4. `node scripts/smoke.mjs`

## 可选：本地 SMTP

开发邮件可用 [Mailpit](https://mailpit.axllent.org/) 或 [MailHog](https://github.com/mailhog/MailHog)，`SMTP_HOST=localhost`、`SMTP_PORT=1025`，与 `deploy/env.example` 一致。