#!/usr/bin/env node
/**
 * Cursor agent E2E: login → create cursor agent → start bridge → DM → wait for non-echo reply.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const API = process.env.PUBLIC_API_URL || "http://127.0.0.1:8080";
const WS = process.env.NATIVEOFFICE_WS_URL || "ws://127.0.0.1:8090/ws";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function req(p, init = {}) {
  const res = await fetch(`${API}${p}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init.headers || {}) },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (!res.ok) throw new Error(`${p} -> ${res.status} ${text}`);
  return body;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isEcho(text) {
  return /已理解（Cursor 本地桥接/.test(text || "");
}

async function main() {
  console.log("smoke-cursor API", API);
  await req("/healthz");

  const email = `cursor_smoke_${Date.now()}@example.com`;
  const password = "SmokeTest1!";
  try {
    await req("/api/v1/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, displayName: "Cursor Smoke" }),
    });
  } catch {
    /* ignore */
  }
  const login = await req("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  const token = login.accessToken;
  const auth = { authorization: `Bearer ${token}` };

  const orgs = await req("/api/v1/orgs", { headers: auth });
  const orgId = orgs[0]?.orgId;
  if (!orgId) throw new Error("no org");

  const created = await req("/api/v1/agents", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({
      name: `CursorBot_${Date.now().toString(36)}`,
      type: "cursor",
      orgId,
      capabilities: ["code", "chat"],
    }),
  });
  const agentId = created.agent?.id ?? created.id;
  const botId = created.botId;
  const botKey = created.botKey;
  console.log("agent", agentId, botId);

  const bridge = spawn(process.execPath, [path.join(root, "plugins/cursor/dist/bridge.js")], {
    env: {
      ...process.env,
      NATIVEOFFICE_WS_URL: WS,
      NATIVEOFFICE_BOT_ID: botId,
      NATIVEOFFICE_BOT_KEY: botKey,
      NATIVEOFFICE_API_URL: API,
      CURSOR_CWD: root,
      CURSOR_MODEL: process.env.CURSOR_MODEL || "composer-2.5",
      CURSOR_REPLY_MODE: "sdk",
      CURSOR_SDK_TIMEOUT_MS: process.env.CURSOR_SDK_TIMEOUT_MS || "120000",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  bridge.stdout.on("data", (d) => process.stdout.write(`[cursor] ${d}`));
  bridge.stderr.on("data", (d) => process.stderr.write(`[cursor:err] ${d}`));

  let online = false;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const list = await req("/api/v1/agents", { headers: auth });
    if (list.find((a) => a.id === agentId)?.online) {
      online = true;
      break;
    }
  }
  console.log("online", online);
  if (!online) {
    bridge.kill();
    throw new Error("cursor bridge never online");
  }

  const conv = await req("/api/v1/conversations", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({
      orgId,
      type: "agent_dm",
      title: "cursor smoke",
      agentIds: [agentId],
    }),
  });
  const conversationId = conv.id;
  console.log("conversation", conversationId);

  const prompt =
    "用一句话回答：NativeOffice 仓库根目录下 package.json 里的 name 字段是什么？只输出 name 值。";
  await req(`/api/v1/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ text: prompt, clientMsgId: crypto.randomUUID() }),
  });
  console.log("user message sent");

  let reply = null;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    const msgs = await req(`/api/v1/conversations/${conversationId}/messages`, { headers: auth });
    const agentMsg = (Array.isArray(msgs) ? msgs : []).find((m) => m.senderAgentId && m.text);
    if (agentMsg?.text) {
      reply = agentMsg;
      break;
    }
  }

  bridge.kill();
  if (!reply) {
    console.error("NO_REPLY");
    process.exit(1);
  }
  console.log("REPLY_TEXT", reply.text.slice(0, 500));
  if (isEcho(reply.text)) {
    console.error("ECHO_FALLBACK — Cursor SDK did not produce a real reply");
    process.exit(2);
  }
  console.log("CURSOR_REPLY_OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
