/**
 * WorkBuddy Sidecar Bridge — implements agent_channel; talks to local WorkBuddy/CLI when available.
 * Git credentials must be fetched via /api/v1/internal/credentials/resolve (secret ref id only).
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import WebSocket from "ws";
import { makeEnvelope, PROTOCOL_VERSION } from "@nativeoffice/protocol";

const wsUrl = process.env.NATIVEOFFICE_WS_URL ?? "ws://localhost:8090/ws";
const botId = process.env.NATIVEOFFICE_BOT_ID ?? "";
const botKey = process.env.NATIVEOFFICE_BOT_KEY ?? "";
const apiUrl = process.env.NATIVEOFFICE_API_URL ?? "http://localhost:8080";
const llmModel = process.env.WORKBUDDY_LLM_MODEL ?? "gpt-4o-mini";

if (!botId || !botKey) {
  console.error("NATIVEOFFICE_BOT_ID / NATIVEOFFICE_BOT_KEY required");
  process.exit(1);
}

type ApprovalWaiter = { resolve: (ok: boolean) => void };
const pendingByRunId = new Map<string, ApprovalWaiter>();
const pendingByApprovalId = new Map<string, ApprovalWaiter>();
const cancelledRuns = new Set<string>();

async function resolveGitToken(secretRefId: string) {
  const res = await fetch(`${apiUrl}/api/v1/internal/credentials/resolve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secretRefId, botId }),
  });
  if (!res.ok) throw new Error("credential resolve failed");
  return (await res.json()) as { token: string };
}

function connect() {
  const ws = new WebSocket(wsUrl);
  ws.on("open", () => {
    ws.send(
      JSON.stringify(
        makeEnvelope("auth", {
          trace_id: "auth",
          tenant_id: "default",
          bot_id: botId,
          payload: { bot_id: botId, bot_key: botKey },
        }),
      ),
    );
    setInterval(() => {
      ws.send(JSON.stringify(makeEnvelope("ping", { trace_id: "ping", tenant_id: "default", payload: {} })));
    }, 30000);
  });

  ws.on("message", async (raw) => {
    const env = JSON.parse(String(raw)) as {
      type: string;
      run_id?: string;
      session_id?: string;
      tenant_id?: string;
      payload?: Record<string, unknown>;
    };
    if (env.type === "inbound_user") {
      void handleInbound(ws, env).catch((err) => console.error("inbound error", err));
    } else if (env.type === "approval_result") {
      const approvalId = String(env.payload?.approval_id ?? "");
      const decision = String(env.payload?.decision ?? "rejected");
      const ok = decision === "approved";
      pendingByApprovalId.get(approvalId)?.resolve(ok);
      pendingByApprovalId.delete(approvalId);
      const runId = env.run_id ?? "";
      if (runId) {
        pendingByRunId.get(runId)?.resolve(ok);
        pendingByRunId.delete(runId);
      }
    } else if (env.type === "cancel") {
      const runId = env.run_id ?? "";
      if (runId) {
        cancelledRuns.add(runId);
        console.log("cancel", runId);
      }
    }
  });

  ws.on("close", () => setTimeout(connect, 3000));
}

function isCancelled(runId: string) {
  return cancelledRuns.has(runId);
}

function waitForApproval(runId: string, timeoutMs = Number(process.env.APPROVAL_WAIT_MS ?? 600_000)): Promise<boolean> {
  return new Promise((resolve) => {
    const waiter: ApprovalWaiter = {
      resolve: (ok) => {
        clearTimeout(timer);
        pendingByRunId.delete(runId);
        resolve(ok);
      },
    };
    pendingByRunId.set(runId, waiter);
    const timer = setTimeout(() => {
      if (pendingByRunId.get(runId) === waiter) {
        pendingByRunId.delete(runId);
        resolve(false);
      }
    }, timeoutMs);
  });
}

function resolveWorkbuddyBin(): string | null {
  const fromEnv = process.env.WORKBUDDY_BIN?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  if (process.env.WORKBUDDY_FORCE_CLI === "1") return "workbuddy";
  return null;
}

function runWorkbuddyCli(prompt: string): Promise<string | null> {
  const bin = resolveWorkbuddyBin();
  if (!bin) return Promise.resolve(null);
  const timeoutMs = Number(process.env.WORKBUDDY_CLI_TIMEOUT_MS ?? 5000);
  return new Promise((resolve) => {
    let settled = false;
    const done = (v: string | null) => {
      if (settled) return;
      settled = true;
      resolve(v);
    };
    const child = spawn(bin, ["chat", prompt], {
      env: process.env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      done(null);
    }, timeoutMs);
    child.stdout?.on("data", (d) => {
      out += String(d);
    });
    child.stderr?.on("data", (d) => {
      err += String(d);
    });
    child.on("error", () => {
      clearTimeout(timer);
      done(null);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && !out.trim()) {
        done(null);
        return;
      }
      done(out.trim() || err.trim() || null);
    });
  });
}

async function callWorkbuddyLlm(prompt: string): Promise<string | null> {
  const base = process.env.WORKBUDDY_LLM_BASE_URL;
  const key = process.env.WORKBUDDY_LLM_API_KEY;
  if (!base || !key) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Number(process.env.WORKBUDDY_LLM_TIMEOUT_MS ?? 8000));
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${key}`,
      },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: llmModel,
        messages: [
          {
            role: "system",
            content:
              "你是 WorkBuddy 办公协作助手。简洁、可操作地回答；涉及任务指派与协作时说明步骤。使用与用户相同的语言。",
          },
          { role: "user", content: prompt },
        ],
        temperature: 0.3,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return data.choices?.[0]?.message?.content?.trim() ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function intelligentEcho(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "（空消息）请描述你想完成的协作或办公任务。";
  const preview = trimmed.length > 120 ? `${trimmed.slice(0, 120)}…` : trimmed;
  const hints: string[] = [];
  if (/任务|指派|todo|跟进/i.test(trimmed)) hints.push("可结合平台任务与智能体指派。");
  if (/测试|test|用例/i.test(trimmed)) hints.push("可创建任务并指派 test 能力智能体。");
  if (/删|remove|rm /i.test(trimmed)) hints.push("涉及删除需经平台审批（L3）。");
  const hintLine = hints.length ? `\n\n提示：${hints.join(" ")}` : "";
  return `已理解（WorkBuddy 本地桥接 · protocol v${PROTOCOL_VERSION}）：「${preview}」${hintLine}`;
}

async function produceReply(text: string): Promise<string> {
  const mode = (process.env.WORKBUDDY_REPLY_MODE ?? "auto").toLowerCase();
  try {
    if (mode === "echo") return intelligentEcho(text);
    if (mode === "cli" || mode === "auto") {
      const cli = await Promise.race([
        runWorkbuddyCli(text),
        sleep(Number(process.env.WORKBUDDY_CLI_TIMEOUT_MS ?? 5000)).then(() => null),
      ]);
      if (cli) return cli;
      if (mode === "cli") return intelligentEcho(text);
    }
    if (mode === "llm" || mode === "auto") {
      const llm = await Promise.race([
        callWorkbuddyLlm(text),
        sleep(Number(process.env.WORKBUDDY_LLM_TIMEOUT_MS ?? 8000)).then(() => null),
      ]);
      if (llm) return llm;
    }
  } catch (err) {
    console.error("produceReply error", err);
  }
  return intelligentEcho(text);
}

function sendPartial(
  ws: WebSocket,
  env: { run_id?: string; session_id?: string; tenant_id?: string },
  conversationId: string,
  runId: string,
  textDelta: string,
  thinking?: boolean,
) {
  ws.send(
    JSON.stringify(
      makeEnvelope("stream_partial", {
        trace_id: runId,
        tenant_id: env.tenant_id ?? "default",
        bot_id: botId,
        run_id: runId,
        session_id: conversationId,
        payload: {
          conversation_id: conversationId,
          run_id: runId,
          text_delta: textDelta,
          ...(thinking ? { thinking: true } : {}),
        },
      }),
    ),
  );
}

async function streamReply(
  ws: WebSocket,
  env: { run_id?: string; session_id?: string; tenant_id?: string },
  conversationId: string,
  runId: string,
  reply: string,
) {
  for (const chunk of chunkText(reply, 16)) {
    if (isCancelled(runId)) return;
    sendPartial(ws, env, conversationId, runId, chunk);
    await sleep(15);
  }
  if (isCancelled(runId)) return;
  ws.send(
    JSON.stringify(
      makeEnvelope("stream_final", {
        trace_id: runId,
        tenant_id: env.tenant_id ?? "default",
        bot_id: botId,
        run_id: runId,
        session_id: conversationId,
        payload: { conversation_id: conversationId, run_id: runId, text: reply },
      }),
    ),
  );
  cancelledRuns.delete(runId);
}

async function handleInbound(
  ws: WebSocket,
  env: { run_id?: string; session_id?: string; tenant_id?: string; payload?: Record<string, unknown> },
) {
  const runId = env.run_id ?? "run";
  const conversationId = String(env.payload?.conversation_id ?? env.session_id ?? "");
  const text = String(env.payload?.text ?? "");
  const ctx = env.payload?.context as { task?: { secretRefId?: string } } | undefined;
  console.log("inbound", runId, conversationId, text.slice(0, 80));

  if (ctx?.task?.secretRefId) {
    try {
      await resolveGitToken(String(ctx.task.secretRefId));
    } catch (e) {
      console.warn(e);
    }
  }

  sendPartial(ws, env, conversationId, runId, "正在思考…", true);

  const dangerous = /删除|rm\s|Remove-Item|del\s|unlink|rmdir/i.test(text);
  if (dangerous) {
    ws.send(
      JSON.stringify(
        makeEnvelope("approval_request", {
          trace_id: runId,
          tenant_id: env.tenant_id ?? "default",
          bot_id: botId,
          run_id: runId,
          session_id: conversationId,
          payload: {
            action_type: "shell",
            action_summary: "执行删除相关命令",
            impact: text,
            suggested_level: "L3",
            command: text.match(/rm\s+[^\s]+/i)?.[0] ?? "rm -rf ./tmp",
            paths: ["./tmp"],
          },
        }),
      ),
    );
    const approved = await waitForApproval(runId);
    if (isCancelled(runId)) return;
    if (!approved) {
      const denied = "操作未获批准，已取消删除相关动作。";
      await streamReply(ws, env, conversationId, runId, denied);
      return;
    }
    sendPartial(ws, env, conversationId, runId, "审批已通过，继续处理…", true);
  }

  if (isCancelled(runId)) return;

  const reply = await produceReply(text);
  console.log("reply ready", runId, reply.slice(0, 80));
  if (isCancelled(runId)) return;
  await streamReply(ws, env, conversationId, runId, reply);
  console.log("stream_final sent", runId);
}

function chunkText(s: string, size: number) {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
  return out;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

connect();
console.log("nativeoffice workbuddy bridge connecting to", wsUrl);