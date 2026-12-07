#!/usr/bin/env node
/**
 * Acceptance gate for local / private deploy.
 * Runs: health → smoke-e2e → smoke-chat (Hermes echo loop).
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API = process.env.PUBLIC_API_URL || "http://127.0.0.1:8080";
const GW = process.env.GATEWAY_URL || "http://127.0.0.1:8090";

async function check(url) {
  const res = await fetch(`${url}/healthz`);
  if (!res.ok) throw new Error(`${url}/healthz -> ${res.status}`);
  return res.json();
}

function runNode(script, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, script)], {
      cwd: root,
      env: { ...process.env, HERMES_REPLY_MODE: "echo", ...env },
      stdio: "inherit",
      windowsHide: true,
    });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${script} exit ${code}`))));
  });
}

async function main() {
  console.log("== accept: health ==");
  console.log("api", await check(API));
  console.log("gateway", await check(GW));

  console.log("\n== accept: smoke-e2e ==");
  await runNode("scripts/smoke-e2e.mjs");

  console.log("\n== accept: smoke-chat ==");
  await runNode("scripts/smoke-chat.mjs");

  console.log("\nACCEPT OK");
}

main().catch((err) => {
  console.error("ACCEPT FAILED", err);
  process.exit(1);
});
