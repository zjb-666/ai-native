$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root "tools"
New-Item -ItemType Directory -Force -Path $tools | Out-Null

Write-Host "== Redis =="
$redis = "C:\Program Files\Redis\redis-server.exe"
if (Test-Path $redis) {
  Start-Process -FilePath $redis -WindowStyle Minimized
  Write-Host "redis-server started"
} else {
  Write-Host "Redis not found. winget install Redis.Redis"
}

Write-Host "== NATS =="
$nats = Get-ChildItem "$tools\nats" -Recurse -Filter nats-server.exe | Select-Object -First 1
if ($nats) {
  Start-Process -FilePath $nats.FullName -ArgumentList @("-js","-m","8222") -WindowStyle Minimized
  Write-Host "nats-server started with JetStream"
} else {
  Write-Host "nats-server missing under tools/nats"
}

Write-Host "== Postgres =="
$psql = Get-ChildItem "C:\Program Files\PostgreSQL" -Recurse -Filter psql.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if ($psql) {
  Write-Host "PostgreSQL found at $($psql.DirectoryName). Ensure service is running and DATABASE_URL in .env matches."
} else {
  Write-Host "PostgreSQL not installed yet. See scripts/dev-deps.md or winget install PostgreSQL.PostgreSQL.16"
}

Write-Host "Deps bootstrap done. Next: pnpm --filter @nativeoffice/api db:migrate"
