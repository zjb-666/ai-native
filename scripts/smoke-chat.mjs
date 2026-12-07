#!/usr/bin/env node
/**
 * Full chat loop: login → create Hermes agent → start bridge → DM → wait for reply.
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

async function main() {
  console.log("smoke-chat API", API);
  await req("/healthz");

  const email = `chat_${Date.now()}@example.com`;
  const password = "SmokeTest1!";
  try {
    await req("/api/v1/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, displayName: "Chat Smoke" }),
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
  if (!orgId) throw new Error("no org — bootstrap first");

  const created = await req("/api/v1/agents", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({
      name: `HermesSmoke_${Date.now().toString(36)}`,
      type: "hermes",
      orgId,
    }),
  });
  const agentId = created.agent?.id ?? created.id;
  const botId = created.botId;
  const botKey = created.botKey;
  console.log("agent", agentId, botId);

  const bridge = spawn(
    process.execPath,
    [path.join(root, "plugins/hermes/dist/bridge.js")],
    {
      env: {
        ...process.env,
        NATIVEOFFICE_WS_URL: WS,
        NATIVEOFFICE_BOT_ID: botId,
        NATIVEOFFICE_BOT_KEY: botKey,
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  bridge.stdout.on("data", (d) => process.stdout.write(`[hermes] ${d}`));
  bridge.stderr.on("data", (d) => process.stderr.write(`[hermes:err] ${d}`));

  // wait until online
  let online = false;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    const list = await req("/api/v1/agents", { headers: auth });
    const row = list.find((a) => a.id === agentId);
    if (row?.online) {
      online = true;
      break;
    }
  }
  console.log("online", online);
  if (!online) {
    bridge.kill();
    throw new Error("bridge never came online");
  }

  const conv = await req("/api/v1/conversations", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({
      orgId,
      type: "agent_dm",
      title: "smoke dm",
      agentIds: [agentId],
    }),
  });
  const conversationId = conv.id;
  console.log("conversation", conversationId);

  await req(`/api/v1/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({
      text: "hello who are you",
      clientMsgId: crypto.randomUUID(),
    }),
  });
  console.log("user message sent");

  let reply = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const msgs = await req(`/api/v1/conversations/${conversationId}/messages`, { headers: auth });
    const agentMsg = (Array.isArray(msgs) ? msgs : []).find((m) => m.senderAgentId);
    if (agentMsg?.text) {
      reply = agentMsg;
      break;
    }
  }

  bridge.kill();
  if (!reply) {
    const diag = await req(`/api/v1/conversations/${conversationId}/messages`, { headers: auth }).catch(() => null);
    console.error("NO_REPLY", diag);
    process.exit(1);
  }
  console.log("REPLY_OK", reply.text.slice(0, 200));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
