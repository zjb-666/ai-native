import type { FastifyInstance } from "fastify";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { nanoid } from "nanoid";
import type { AppContext } from "../app-context.js";
import {
  agentOutbox,
  agentReplyModes,
  agentRuns,
  agents,
  conversationMembers,
  conversations,
  messages,
  orgMemberships,
  users,
} from "../db/schema.js";
import { requireAuth } from "../plugins/auth.js";
import { publish } from "../lib/nats.js";
import { makeEnvelope } from "@nativeoffice/protocol";
import { hasOrgMembership } from "./spaces.js";

export async function conversationRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/conversations", async (req) => {
    const auth = requireAuth(req);
    const memberRows = await ctx.db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(eq(conversationMembers.userId, auth.userId));
    const ids = memberRows.map((m) => m.conversationId);
    if (!ids.length) return [];
    return ctx.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.tenantId, auth.tenantId),
          isNull(conversations.deletedAt),
          inArray(conversations.id, ids),
        ),
      )
      .orderBy(desc(conversations.updatedAt));
  });

  app.post("/api/v1/conversations", async (req, reply) => {
    const auth = requireAuth(req);
    const body = z
      .object({
        orgId: z.string().uuid(),
        type: z.enum(["dm", "group", "agent_dm"]),
        title: z.string().optional(),
        userIds: z.array(z.string().uuid()).default([]),
        agentIds: z.array(z.string().uuid()).default([]),
        hopLimit: z.number().int().min(1).max(20).optional(),
      })
      .parse(req.body);

    if (!await hasOrgMembership(ctx, auth, body.orgId)) return reply.code(404).send({ error: "NOT_FOUND" });
    const userIds = [...new Set(body.userIds)];
    const agentIds = [...new Set(body.agentIds)];
    if (userIds.length) {
      const allowed = await ctx.db.select({ id: orgMemberships.userId }).from(orgMemberships)
        .innerJoin(users, and(eq(users.id, orgMemberships.userId), eq(users.tenantId, auth.tenantId)))
        .where(and(eq(orgMemberships.tenantId, auth.tenantId), eq(orgMemberships.orgId, body.orgId), inArray(orgMemberships.userId, userIds)));
      if (new Set(allowed.map((row) => row.id)).size !== userIds.length) return reply.code(404).send({ error: "NOT_FOUND" });
    }
    if (agentIds.length) {
      const allowed = await ctx.db.select({ id: agents.id }).from(agents)
        .where(and(eq(agents.tenantId, auth.tenantId), isNull(agents.deletedAt), inArray(agents.id, agentIds)));
      if (allowed.length !== agentIds.length) return reply.code(404).send({ error: "NOT_FOUND" });
    }

    const [conv] = await ctx.db
      .insert(conversations)
      .values({
        tenantId: auth.tenantId,
        orgId: body.orgId,
        type: body.type,
        title: body.title,
        hopLimit: body.hopLimit ?? 5,
        createdBy: auth.userId,
      })
      .returning();

    const memberValues = [
      { tenantId: auth.tenantId, conversationId: conv!.id, userId: auth.userId, role: "owner" },
      ...userIds
        .filter((id) => id !== auth.userId)
        .map((userId) => ({
          tenantId: auth.tenantId,
          conversationId: conv!.id,
          userId,
          role: "member",
        })),
      ...agentIds.map((agentId) => ({
        tenantId: auth.tenantId,
        conversationId: conv!.id,
        agentId,
        role: "agent",
      })),
    ];
    for (const m of memberValues) {
      await ctx.db.insert(conversationMembers).values(m);
    }
    for (const agentId of agentIds) {
      await ctx.db.insert(agentReplyModes).values({
        tenantId: auth.tenantId,
        conversationId: conv!.id,
        agentId,
        // 单聊智能体默认自动回复；群聊默认仅 @
        mode: body.type === "agent_dm" ? "auto" : "mention_only",
      });
    }
    return conv;
  });

  app.get("/api/v1/conversations/:id/messages", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    await assertMember(ctx, id, auth.userId);
    return ctx.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, id))
      .orderBy(desc(messages.createdAt))
      .limit(100);
  });

  app.post("/api/v1/conversations/:id/messages", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const body = z
      .object({
        text: z.string().min(1),
        clientMsgId: z.string().min(1),
        replyToMessageId: z.string().uuid().optional(),
        mentionAgentIds: z.array(z.string().uuid()).optional(),
        fileIds: z.array(z.string().uuid()).optional(),
      })
      .parse(req.body);

    await assertMember(ctx, id, auth.userId);

    const existing = await ctx.db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, id), eq(messages.clientMsgId, body.clientMsgId)))
      .limit(1);
    if (existing[0]) return existing[0];

    const mentions = body.mentionAgentIds ?? (await extractMentions(ctx, id, body.text));
    const [msg] = await ctx.db
      .insert(messages)
      .values({
        tenantId: auth.tenantId,
        conversationId: id,
        clientMsgId: body.clientMsgId,
        senderUserId: auth.userId,
        type: "text",
        text: body.text,
        replyToMessageId: body.replyToMessageId,
        mentionAgentIds: mentions,
        fileIds: body.fileIds ?? [],
      })
      .returning();

    await ctx.db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, id));

    await publish(ctx.nc, "no.event.conversation", {
      type: "message.created",
      conversationId: id,
      message: msg,
    });

    const targets = await resolveAgentTargets(ctx, id, mentions, body.text);
    for (const agent of targets) {
      const runId = `run_${nanoid(12)}`;
      await ctx.db.insert(agentRuns).values({
        id: runId,
        tenantId: auth.tenantId,
        agentId: agent.id,
        conversationId: id,
        status: "running",
      });
      const envelope = makeEnvelope("inbound_user", {
        trace_id: runId,
        tenant_id: auth.tenantId,
        bot_id: agent.botId,
        session_id: id,
        run_id: runId,
        payload: {
          conversation_id: id,
          message_id: msg!.id,
          text: body.text,
          mention_agent_ids: mentions,
          file_ids: body.fileIds ?? [],
          reply_to_message_id: body.replyToMessageId,
          hop_count: 0,
        },
      });
      const expiresAt = new Date(Date.now() + ctx.env.OUTBOX_TTL_HOURS * 3600 * 1000);
      await ctx.db.insert(agentOutbox).values({
        tenantId: auth.tenantId,
        botId: agent.botId,
        conversationId: id,
        messageId: msg!.id,
        runId,
        payload: envelope as unknown as Record<string, unknown>,
        status: agent.online ? "pending" : "queued_offline",
        expiresAt,
      });
      await publish(ctx.nc, "no.message.route", {
        botId: agent.botId,
        online: agent.online,
        envelope,
      });
    }

    return msg;
  });

  app.post("/api/v1/conversations/:id/messages/:messageId/revoke", async (req, reply) => {
    const auth = requireAuth(req);
    const { id, messageId } = req.params as { id: string; messageId: string };
    await assertMember(ctx, id, auth.userId);
    const rows = await ctx.db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
    const msg = rows[0];
    if (!msg || msg.senderUserId !== auth.userId) return reply.code(403).send({ error: "FORBIDDEN" });
    if (Date.now() - msg.createdAt.getTime() > 2 * 60 * 1000) {
      return reply.code(400).send({ error: "REVOKE_WINDOW_EXPIRED" });
    }
    await ctx.db.update(messages).set({ revokedAt: new Date(), text: "" }).where(eq(messages.id, messageId));
    return { ok: true };
  });

  app.patch("/api/v1/conversations/:id/agents/:agentId/reply-mode", async (req) => {
    const auth = requireAuth(req);
    const { id, agentId } = req.params as { id: string; agentId: string };
    const body = z.object({ mode: z.enum(["mention_only", "auto"]) }).parse(req.body);
    await assertMember(ctx, id, auth.userId);
    await ctx.db
      .insert(agentReplyModes)
      .values({
        tenantId: auth.tenantId,
        conversationId: id,
        agentId,
        mode: body.mode,
      })
      .onConflictDoUpdate({
        target: [agentReplyModes.conversationId, agentReplyModes.agentId],
        set: { mode: body.mode, updatedAt: new Date() },
      });
    return { ok: true, mode: body.mode };
  });

  app.post("/api/v1/conversations/:id/runs/:runId/stop", async (req) => {
    const auth = requireAuth(req);
    const { id, runId } = req.params as { id: string; runId: string };
    await assertMember(ctx, id, auth.userId);
    const runs = await ctx.db.select().from(agentRuns).where(eq(agentRuns.id, runId)).limit(1);
    const run = runs[0];
    if (!run) return { error: "NOT_FOUND" };
    if (run.status === "cancelled" || run.status === "cancelling") return { ok: true, status: run.status };
    await ctx.db.update(agentRuns).set({ status: "cancelling", updatedAt: new Date() }).where(eq(agentRuns.id, runId));
    const agentRows = await ctx.db.select().from(agents).where(eq(agents.id, run.agentId)).limit(1);
    const botId = agentRows[0]?.botId;
    if (botId) {
      await publish(ctx.nc, "no.message.route", {
        botId,
        envelope: makeEnvelope("cancel", {
          trace_id: runId,
          tenant_id: auth.tenantId,
          bot_id: botId,
          run_id: runId,
          session_id: id,
          payload: { run_id: runId, reason: "user_stop" },
        }),
      });
    }
    await ctx.db.update(agentRuns).set({ status: "cancelled", updatedAt: new Date() }).where(eq(agentRuns.id, runId));
    return { ok: true, status: "cancelled" };
  });

  app.get("/api/v1/search/messages", async (req) => {
    const auth = requireAuth(req);
    const q = z.object({ q: z.string().min(1) }).parse(req.query);
    return ctx.db.execute(sql`
      select id, conversation_id, text, created_at
      from messages m
      where m.tenant_id = ${auth.tenantId}
        and exists (
          select 1 from conversation_members cm
          join conversations c on c.id = cm.conversation_id
          where cm.conversation_id = m.conversation_id and cm.user_id = ${auth.userId}
            and c.tenant_id = m.tenant_id and c.deleted_at is null
        )
        and m.revoked_at is null
        and text ilike ${"%" + q.q + "%"}
      order by created_at desc
      limit 50
    `);
  });
}

async function assertMember(ctx: AppContext, conversationId: string, userId: string) {
  const rows = await ctx.db
    .select()
    .from(conversationMembers)
    .where(
      and(eq(conversationMembers.conversationId, conversationId), eq(conversationMembers.userId, userId)),
    )
    .limit(1);
  if (!rows[0]) {
    const err = new Error("Forbidden");
    (err as Error & { statusCode: number }).statusCode = 403;
    throw err;
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MENTION_RE = /@([^\s@]+)/g;

async function extractMentions(ctx: AppContext, conversationId: string, text: string): Promise<string[]> {
  const memberAgents = await ctx.db
    .select({ agentId: conversationMembers.agentId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  const agentIds = memberAgents.map((m) => m.agentId).filter(Boolean) as string[];
  if (!agentIds.length) return [];

  const agentRows = await ctx.db
    .select({ id: agents.id, name: agents.name })
    .from(agents)
    .where(inArray(agents.id, agentIds));
  const byName = new Map(agentRows.map((a) => [a.name.toLowerCase(), a.id]));
  const memberSet = new Set(agentIds);

  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(MENTION_RE)) {
    const token = match[1]!;
    let id: string | undefined;
    if (UUID_RE.test(token) && memberSet.has(token)) {
      id = token;
    } else {
      id = byName.get(token.toLowerCase());
    }
    if (id && !seen.has(id)) {
      seen.add(id);
      found.push(id);
    }
  }
  return found;
}

async function resolveAgentTargets(
  ctx: AppContext,
  conversationId: string,
  mentionAgentIds: string[],
  _text: string,
) {
  const memberAgents = await ctx.db
    .select({ agentId: conversationMembers.agentId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  const agentIds = memberAgents.map((m) => m.agentId).filter(Boolean) as string[];
  if (!agentIds.length) return [];

  const modes = await ctx.db
    .select()
    .from(agentReplyModes)
    .where(eq(agentReplyModes.conversationId, conversationId));
  const modeMap = new Map(modes.map((m) => [m.agentId, m.mode]));

  const selected: string[] = [];
  for (const agentId of agentIds) {
    const mode = modeMap.get(agentId) ?? "mention_only";
    if (mode === "auto" || mentionAgentIds.includes(agentId)) selected.push(agentId);
  }
  if (!selected.length) return [];

  const result = [];
  for (const id of selected) {
    const rows = await ctx.db.select().from(agents).where(eq(agents.id, id)).limit(1);
    if (rows[0] && !rows[0].disabled) result.push(rows[0]);
  }
  return result;
}
