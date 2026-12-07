#!/usr/bin/env node

const apiBase = process.env.PUBLIC_API_URL ?? process.env.API_URL ?? "http://localhost:8080";

async function getJson(path) {
  const res = await fetch(`${apiBase}${path}`);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { ok: res.ok, status: res.status, data };
}

function printNextSteps() {
  console.log("\n建议下一步：");
  console.log("  1. 若 needsBootstrap 为 true：POST /api/v1/bootstrap 或打开 Web 向导");
  console.log("  2. pnpm --filter @nativeoffice/api db:migrate（若尚未迁移）");
  console.log("  3. 启动 gateway、worker-jobs、web；创建 Hermes 并启动 plugins/hermes");
  console.log("  4. 参阅 docs/user-manual/getting-started.md");
}

async function main() {
  console.log(`NativeOffice smoke → ${apiBase}\n`);

  const health = await getJson("/healthz");
  console.log("GET /healthz", health.status, health.data);

  if (!health.ok) {
    console.error("\nAPI 未就绪，请先启动 @nativeoffice/api。");
    printNextSteps();
    process.exit(1);
  }

  const bootstrap = await getJson("/api/v1/bootstrap/status");
  console.log("GET /api/v1/bootstrap/status", bootstrap.status, bootstrap.data);

  printNextSteps();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});