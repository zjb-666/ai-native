import type { FastifyInstance } from "fastify";
import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../app-context.js";
import { connectors, connectorAccounts, webhookNonces, tasks } from "../db/schema.js";
import { requireAuth } from "../plugins/auth.js";
import { encryptSecret, decryptSecret } from "../lib/crypto.js";
import { publish } from "../lib/nats.js";
import { writeAudit } from "../services/audit.js";

const SECRET_CONFIG_KEYS = new Set([
  "secret",
  "appSecret",
  "token",
  "password",
  "apiKey",
  "privateKey",
  "webhookSecret",
]);

function maskValue(value: string): string {
  if (value.length <= 4) return "****";
  return `${value.slice(0, 2)}${"*".repeat(Math.min(value.length - 4, 8))}${value.slice(-2)}`;
}

function publicConnectorMetadata(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(config)) {
    if (SECRET_CONFIG_KEYS.has(key)) continue;
    if (key === "appId" && typeof val === "string") {
      out.appId = maskValue(val);
      continue;
    }
    if (typeof val === "string" && /secret|token|password|key/i.test(key)) continue;
    out[key] = val;
  }
  return out;
}

function buildApifoxSyncHintMarkdown(projectId: string, secretRefId?: string): string {
  return `# Apifox 同步 Playbook（Agent Skill）

## 目标
将 OpenAPI / Apifox 项目 \`${projectId}\` 的接口定义转化为可回归的测试场景并执行套件。

## 前置
- 已通过 Connector Account 保存 Apifox Token${secretRefId ? `（ref: \`${secretRefId}\`）` : ""}
- 使用 \`POST /api/v1/internal/credentials/resolve\` 临时解析凭证，**勿**在对话中回显明文

## 步骤

### 1. 分析路由
- 拉取项目接口列表（按模块/标签分组）
- 标注需鉴权、幂等、分页的接口
- 输出「高价值路径」清单（登录 → 核心业务 → 审批/通知）

### 2. 创建场景
- 每个高价值路径生成 1 个场景：前置数据、请求断言、响应 schema 校验
- 失败用例写入空间任务 backlog，标题带 \`[apifox]\`

### 3. 运行套件
- 在 CI 或本机执行 Apifox CLI / 云端套件
- 汇总通过率；回归失败自动创建 backlog 任务并 @负责人

## 完成标准
- 场景数 ≥ 高价值路径数
- 最近一次套件全绿或失败项均有 backlog 任务
`;
}

export async function integrationRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/api/v1/connectors", async (req) => {
    const auth = requireAuth(req);
    const body = z
      .object({
        type: z.enum(["feishu", "apifox", "git", "webhook"]),
        name: z.string(),
        spaceId: z.string().uuid().optional(),
        config: z.record(z.string(), z.unknown()),
        capabilities: z.array(z.string()).optional(),
      })
      .parse(req.body);

    // Feishu limitation note stored in capabilities
    const capabilities = body.capabilities ?? [];
    if (body.type === "feishu") {
      capabilities.push("no_bot_at_bot", "prefer_internal_events");
    }

    const [row] = await ctx.db
      .insert(connectors)
      .values({
        tenantId: auth.tenantId,
        spaceId: body.spaceId,
        type: body.type,
        name: body.name,
        configEnc: encryptSecret(ctx.env.MASTER_KEY, JSON.stringify(body.config)),
        capabilities,
      })
      .returning();

    await writeAudit(ctx.db, {
      tenantId: auth.tenantId,
      action: "connector.create",
      actorUserId: auth.userId,
      resourceType: "connector",
      resourceId: row!.id,
      detail: { type: body.type },
    });
    return { id: row!.id, type: row!.type, name: row!.name, capabilities: row!.capabilities };
  });

  app.get("/api/v1/connectors", async (req) => {
    const auth = requireAuth(req);
    const rows = await ctx.db.select().from(connectors).where(eq(connectors.tenantId, auth.tenantId));
    return rows.map(({ configEnc, ...rest }) => {
      let metadata: Record<string, unknown> = {};
      try {
        const raw = JSON.parse(decryptSecret(ctx.env.MASTER_KEY, configEnc)) as Record<string, unknown>;
        metadata = publicConnectorMetadata(raw);
      } catch {
        metadata = {};
      }
      return { ...rest, metadata };
    });
  });

  app.post("/api/v1/integrations/apifox/sync-hint", async (req) => {
    const auth = requireAuth(req);
    const body = z
      .object({
        projectId: z.string().min(1),
        secretRefId: z.string().uuid().optional(),
        connectorId: z.string().uuid().optional(),
      })
      .parse(req.body);

    if (body.secretRefId) {
      const acc = await ctx.db
        .select()
        .from(connectorAccounts)
        .where(eq(connectorAccounts.id, body.secretRefId))
        .limit(1);
      if (!acc[0] || acc[0].tenantId !== auth.tenantId) {
        return { error: "SECRET_REF_NOT_FOUND" };
      }
    }

    if (body.connectorId) {
      const conn = await ctx.db.select().from(connectors).where(eq(connectors.id, body.connectorId)).limit(1);
      if (!conn[0] || conn[0].tenantId !== auth.tenantId || conn[0].type !== "apifox") {
        return { error: "CONNECTOR_NOT_FOUND" };
      }
    }

    const playbookMarkdown = buildApifoxSyncHintMarkdown(body.projectId, body.secretRefId);
    return {
      projectId: body.projectId,
      secretRefId: body.secretRefId,
      playbookMarkdown,
      steps: [
        { id: "analyze_routes", title: "分析路由", description: "分组接口并标记鉴权与幂等" },
        { id: "create_scenarios", title: "创建场景", description: "为高价值路径生成 Apifox 场景" },
        { id: "run_suite", title: "运行套件", description: "执行回归并回填 backlog" },
      ],
    };
  });

  app.post("/api/v1/integrations/feishu/event", async (req, reply) => {
    const body = req.body as Record<string, unknown>;
    const urlType = body.type === "url_verification";
    if (urlType) {
      const challenge = String(body.challenge ?? "");
      reply.header("X-NativeOffice-Feishu-Note", "bot_at_bot_unsupported_use_internal_events");
      return { challenge };
    }

    reply.header("X-NativeOffice-Feishu-Note", "bot_at_bot_unsupported_use_internal_events");

    const connectorId = String((req.query as { connectorId?: string }).connectorId ?? "");
    let connector = connectorId
      ? (await ctx.db.select().from(connectors).where(eq(connectors.id, connectorId)).limit(1))[0]
      : undefined;

    if (!connector) {
      const feishuConnectors = await ctx.db.select().from(connectors).where(eq(connectors.type, "feishu"));
      const event = body.event as Record<string, unknown> | undefined;
      const appId = (event?.app_id ?? (body.header as Record<string, unknown> | undefined)?.app_id) as string | undefined;
      if (appId) {
        connector = feishuConnectors.find((c) => {
          try {
            const cfg = JSON.parse(decryptSecret(ctx.env.MASTER_KEY, c.configEnc)) as { appId?: string };
            return cfg.appId === appId;
          } catch {
            return false;
          }
        });
      }
    }

    const header = body.header as { event_type?: string } | undefined;
    const eventType = header?.event_type ?? "";
    const isMessage = eventType === "im.message.receive_v1" || eventType === "im.message.message_read_v1";

    let taskCreated: { id: string; title: string } | undefined;
    if (connector?.spaceId && isMessage && eventType === "im.message.receive_v1") {
      const event = body.event as {
        message?: { content?: string; message_id?: string; chat_id?: string };
      };
      let text = "";
      try {
        const content = JSON.parse(event?.message?.content ?? "{}") as { text?: string };
        text = content.text ?? event?.message?.content ?? "";
      } catch {
        text = event?.message?.content ?? "";
      }
      const title = text.trim().split("\n")[0]?.slice(0, 120) || "飞书消息待办";
      const [task] = await ctx.db
        .insert(tasks)
        .values({
          tenantId: connector.tenantId,
          spaceId: connector.spaceId,
          title: `[feishu] ${title}`,
          description: `${text}\n\nmessage_id: ${event?.message?.message_id ?? "-"}\nchat_id: ${event?.message?.chat_id ?? "-"}`,
          status: "backlog",
        })
        .returning();
      taskCreated = { id: task!.id, title: task!.title };

      await publish(ctx.nc, "no.task.external_event", {
        tenantId: connector.tenantId,
        spaceId: connector.spaceId,
        source: "feishu",
        payload: body,
      });
    }

    return {
      ok: true,
      notes: [
        "Feishu 机器人不支持在群内 @另一个机器人（bot@bot）；请使用事件订阅或内部 webhook 串联。",
      ],
      taskCreated,
    };
  });

  app.post("/api/v1/connectors/:id/accounts", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const body = z.object({ label: z.string(), secret: z.string() }).parse(req.body);
    const secretRef = encryptSecret(ctx.env.MASTER_KEY, body.secret);
    const [acc] = await ctx.db
      .insert(connectorAccounts)
      .values({
        tenantId: auth.tenantId,
        connectorId: id,
        label: body.label,
        secretRef,
      })
      .returning();
    return { id: acc!.id, label: acc!.label, secretRefId: acc!.id };
  });

  /** Internal: bridge asks for temporary git credential by ref id — never echo into chat */
  app.post("/api/v1/internal/credentials/resolve", async (req, reply) => {
    const body = z.object({ secretRefId: z.string().uuid(), botId: z.string() }).parse(req.body);
    const rows = await ctx.db.select().from(connectorAccounts).where(eq(connectorAccounts.id, body.secretRefId)).limit(1);
    const acc = rows[0];
    if (!acc) return reply.code(404).send({ error: "NOT_FOUND" });
    const secret = decryptSecret(ctx.env.MASTER_KEY, acc.secretRef);
    return { token: secret, expiresInSeconds: 600 };
  });

  app.post("/api/v1/webhooks/:connectorId", async (req, reply) => {
    const { connectorId } = req.params as { connectorId: string };
    const rows = await ctx.db.select().from(connectors).where(eq(connectors.id, connectorId)).limit(1);
    const connector = rows[0];
    if (!connector) return reply.code(404).send({ error: "NOT_FOUND" });

    const config = JSON.parse(decryptSecret(ctx.env.MASTER_KEY, connector.configEnc)) as {
      secret?: string;
    };
    const ts = String(req.headers["x-timestamp"] ?? "");
    const nonce = String(req.headers["x-nonce"] ?? "");
    const sig = String(req.headers["x-signature"] ?? "");
    if (!ts || !nonce || !sig || !config.secret) return reply.code(401).send({ error: "MISSING_SIG" });
    if (Math.abs(Date.now() - Number(ts) * 1000) > 5 * 60 * 1000) {
      return reply.code(401).send({ error: "TIMESTAMP_WINDOW" });
    }
    try {
      await ctx.db.insert(webhookNonces).values({ tenantId: connector.tenantId, nonce });
    } catch {
      return reply.code(401).send({ error: "REPLAY" });
    }
    const raw = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
    const expected = createHmac("sha256", config.secret).update(`${ts}.${nonce}.${raw}`).digest("hex");
    const a = Buffer.from(expected);
    const b = Buffer.from(sig);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return reply.code(401).send({ error: "BAD_SIG" });

    await publish(ctx.nc, "no.webhook.received", {
      connectorId,
      type: connector.type,
      tenantId: connector.tenantId,
      spaceId: connector.spaceId,
      body: req.body,
    });

    // Prefer internal event over feishu bot@bot for chaining
    if (connector.type === "git" || connector.type === "feishu" || connector.type === "apifox") {
      await publish(ctx.nc, "no.task.external_event", {
        tenantId: connector.tenantId,
        spaceId: connector.spaceId,
        source: connector.type,
        payload: req.body,
      });
    }

    let createdFromApifox = 0;
    if (connector.type === "apifox" && connector.spaceId) {
      const payload = (req.body ?? {}) as {
        failed?: Array<{ name?: string; message?: string; path?: string }>;
        suiteName?: string;
      };
      for (const fail of (payload.failed ?? []).slice(0, 50)) {
        const name = String(fail.name ?? "failed case");
        await ctx.db.insert(tasks).values({
          tenantId: connector.tenantId,
          spaceId: connector.spaceId,
          title: `[apifox] ${name}`.slice(0, 160),
          description: `${fail.message ?? ""}\npath: ${fail.path ?? "-"}\nsuite: ${payload.suiteName ?? "webhook"}`,
          status: "backlog",
        });
        createdFromApifox += 1;
      }
    }
    return { ok: true, createdFromApifox };
  });

  app.post("/api/v1/integrations/feishu/create-task", async (req) => {
    const auth = requireAuth(req);
    const body = z
      .object({
        spaceId: z.string().uuid(),
        title: z.string(),
        description: z.string().optional(),
        threadId: z.string().optional(),
      })
      .parse(req.body);
    const [task] = await ctx.db
      .insert(tasks)
      .values({
        tenantId: auth.tenantId,
        spaceId: body.spaceId,
        title: body.title,
        description: `${body.description ?? ""}\n\n飞书话题: ${body.threadId ?? "-"}`,
        status: "backlog",
      })
      .returning();
    return task;
  });

  /** Send a Feishu IM message when connector has appId/appSecret (tenant_access_token). */
  app.post("/api/v1/integrations/feishu/send-message", async (req, reply) => {
    const auth = requireAuth(req);
    const body = z
      .object({
        connectorId: z.string().uuid(),
        receiveId: z.string().min(1),
        receiveIdType: z.enum(["open_id", "user_id", "chat_id", "email"]).default("chat_id"),
        text: z.string().min(1),
      })
      .parse(req.body);

    const rows = await ctx.db.select().from(connectors).where(eq(connectors.id, body.connectorId)).limit(1);
    const connector = rows[0];
    if (!connector || connector.tenantId !== auth.tenantId || connector.type !== "feishu") {
      return reply.code(404).send({ error: "CONNECTOR_NOT_FOUND" });
    }
    let cfg: { appId?: string; appSecret?: string };
    try {
      cfg = JSON.parse(decryptSecret(ctx.env.MASTER_KEY, connector.configEnc)) as {
        appId?: string;
        appSecret?: string;
      };
    } catch {
      return reply.code(400).send({ error: "BAD_CONNECTOR_CONFIG" });
    }
    if (!cfg.appId || !cfg.appSecret) {
      return reply.code(400).send({ error: "MISSING_APP_CREDENTIALS" });
    }

    const tokenRes = await fetch("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ app_id: cfg.appId, app_secret: cfg.appSecret }),
    });
    const tokenJson = (await tokenRes.json()) as { tenant_access_token?: string; code?: number; msg?: string };
    if (!tokenRes.ok || !tokenJson.tenant_access_token) {
      return reply.code(502).send({ error: "FEISHU_TOKEN_FAILED", detail: tokenJson });
    }

    const sendRes = await fetch(
      `https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=${encodeURIComponent(body.receiveIdType)}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${tokenJson.tenant_access_token}`,
        },
        body: JSON.stringify({
          receive_id: body.receiveId,
          msg_type: "text",
          content: JSON.stringify({ text: body.text }),
        }),
      },
    );
    const sendJson = await sendRes.json();
    if (!sendRes.ok) {
      return reply.code(502).send({ error: "FEISHU_SEND_FAILED", detail: sendJson });
    }
    return { ok: true, feishu: sendJson };
  });

  /** Apifox / CI webhook: create failed-case backlog tasks when space-bound. */
  app.post("/api/v1/integrations/apifox/ingest-result", async (req, reply) => {
    const auth = requireAuth(req);
    const body = z
      .object({
        connectorId: z.string().uuid(),
        suiteName: z.string().default("apifox-suite"),
        failed: z
          .array(
            z.object({
              name: z.string(),
              message: z.string().optional(),
              path: z.string().optional(),
            }),
          )
          .default([]),
        passed: z.number().int().nonnegative().default(0),
        raw: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(req.body);

    const rows = await ctx.db.select().from(connectors).where(eq(connectors.id, body.connectorId)).limit(1);
    const connector = rows[0];
    if (!connector || connector.tenantId !== auth.tenantId || connector.type !== "apifox") {
      return reply.code(404).send({ error: "CONNECTOR_NOT_FOUND" });
    }
    if (!connector.spaceId) {
      return reply.code(400).send({ error: "CONNECTOR_NEEDS_SPACE" });
    }

    const created: Array<{ id: string; title: string }> = [];
    for (const fail of body.failed.slice(0, 50)) {
      const title = `[apifox] ${fail.name}`.slice(0, 160);
      const [task] = await ctx.db
        .insert(tasks)
        .values({
          tenantId: auth.tenantId,
          spaceId: connector.spaceId,
          title,
          description: `${fail.message ?? ""}\npath: ${fail.path ?? "-"}\nsuite: ${body.suiteName}`,
          status: "backlog",
        })
        .returning();
      created.push({ id: task!.id, title: task!.title });
    }

    await publish(ctx.nc, "no.task.external_event", {
      tenantId: auth.tenantId,
      spaceId: connector.spaceId,
      source: "apifox",
      payload: { suiteName: body.suiteName, passed: body.passed, failedCount: body.failed.length, raw: body.raw },
    });

    return { ok: true, createdCount: created.length, created };
  });
}
