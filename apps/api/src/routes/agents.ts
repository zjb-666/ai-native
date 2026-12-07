import type { FastifyInstance } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { AGENT_TYPES } from "@nativeoffice/shared";
import type { AppContext } from "../app-context.js";
import { agents, orgMemberships } from "../db/schema.js";
import { hashSecret, randomToken } from "../lib/crypto.js";
import { requireAuth } from "../plugins/auth.js";
import { writeAudit } from "../services/audit.js";
import { publish } from "../lib/nats.js";
import { findMemberSpace, hasOrgMembership } from "./spaces.js";

export async function agentRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/agents", async (req) => {
    const auth = requireAuth(req);
    return ctx.db
      .select({
        id: agents.id,
        name: agents.name,
        type: agents.type,
        online: agents.online,
        pluginVersion: agents.pluginVersion,
        lastSeenAt: agents.lastSeenAt,
        totalTokens: agents.totalTokens,
        kind: agents.kind,
        capabilities: agents.capabilities,
      })
      .from(agents)
      .where(and(eq(agents.tenantId, auth.tenantId), isNull(agents.deletedAt)));
  });

  app.post("/api/v1/agents", async (req, reply) => {
    const auth = requireAuth(req);
    const body = z
      .object({
        name: z.string().trim().min(1).max(200),
        type: z.enum(AGENT_TYPES),
        orgId: z.string().uuid(),
        spaceId: z.string().uuid().optional(),
        capabilities: z.array(z.string()).optional(),
      })
      .parse(req.body);

    if (!await hasOrgMembership(ctx, auth, body.orgId)) return reply.code(404).send({ error: "NOT_FOUND" });
    if (body.spaceId && !await findMemberSpace(ctx, auth, body.spaceId)) return reply.code(404).send({ error: "NOT_FOUND" });
    reply.header("Cache-Control", "no-store");

    const botId = `bot_${randomToken(12)}`;
    const botKey = `key_${randomToken(24)}`;
    const [row] = await ctx.db
      .insert(agents)
      .values({
        tenantId: auth.tenantId,
        orgId: body.orgId,
        spaceId: body.spaceId,
        ownerUserId: auth.userId,
        name: body.name,
        type: body.type,
        kind: body.type === "super" ? "super" : "worker",
        capabilities: body.capabilities ?? [],
        botId,
        botKeyHash: hashSecret(botKey),
      })
      .returning();

    await writeAudit(ctx.db, {
      tenantId: auth.tenantId,
      action: "agent.create",
      actorUserId: auth.userId,
      resourceType: "agent",
      resourceId: row!.id,
    });

    const installCmd = buildInstallCommand(body.type, botId, botKey, ctx.env.PUBLIC_WS_URL);
    return {
      agent: { ...row, botKey: undefined, botKeyHash: undefined },
      botId,
      botKey,
      installCommand: installCmd,
    };
  });

  app.get("/api/v1/agents/:id", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const rows = await ctx.db
      .select()
      .from(agents)
      .where(and(eq(agents.id, id), eq(agents.tenantId, auth.tenantId)))
      .limit(1);
    const a = rows[0];
    if (!a) return { error: "NOT_FOUND" };
    const { botKeyHash: _, botKeyHashPrev: __, ...safe } = a;
    return {
      ...safe,
      installCommandHint: buildInstallCommand(a.type, a.botId, "<BOT_KEY>", ctx.env.PUBLIC_WS_URL),
    };
  });

  app.post("/api/v1/agents/:id/rotate-key", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const rows = await ctx.db.select().from(agents).where(eq(agents.id, id)).limit(1);
    const a = rows[0];
    if (!a || a.tenantId !== auth.tenantId) return { error: "NOT_FOUND" };
    const newKey = `key_${randomToken(24)}`;
    await ctx.db
      .update(agents)
      .set({
        botKeyHashPrev: a.botKeyHash,
        botKeyPrevExpiresAt: new Date(Date.now() + 24 * 3600 * 1000),
        botKeyHash: hashSecret(newKey),
        updatedAt: new Date(),
      })
      .where(eq(agents.id, id));
    await writeAudit(ctx.db, {
      tenantId: auth.tenantId,
      action: "agent.rotate_key",
      actorUserId: auth.userId,
      resourceType: "agent",
      resourceId: id,
    });
    return { botId: a.botId, botKey: newKey };
  });

  app.post("/api/v1/internal/agents/auth", async (req, reply) => {
    const body = z.object({ botId: z.string(), botKey: z.string() }).parse(req.body);
    const rows = await ctx.db.select().from(agents).where(eq(agents.botId, body.botId)).limit(1);
    const a = rows[0];
    if (!a || a.disabled || a.deletedAt) return reply.code(401).send({ ok: false });
    const h = hashSecret(body.botKey);
    const ok =
      h === a.botKeyHash ||
      (a.botKeyHashPrev &&
        h === a.botKeyHashPrev &&
        a.botKeyPrevExpiresAt &&
        a.botKeyPrevExpiresAt.getTime() > Date.now());
    if (!ok) return reply.code(401).send({ ok: false });
    return { ok: true, agentId: a.id, tenantId: a.tenantId, botId: a.botId };
  });

  app.post("/api/v1/internal/agents/presence", async (req) => {
    const body = z
      .object({
        botId: z.string(),
        online: z.boolean(),
        pluginVersion: z.string().optional(),
      })
      .parse(req.body);
    await ctx.db
      .update(agents)
      .set({
        online: body.online,
        pluginVersion: body.pluginVersion,
        lastSeenAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(agents.botId, body.botId));
    await publish(ctx.nc, "no.presence", body);
    return { ok: true };
  });

  app.get("/api/v1/orgs", async (req) => {
    const auth = requireAuth(req);
    const memberships = await ctx.db
      .select()
      .from(orgMemberships)
      .where(and(eq(orgMemberships.userId, auth.userId), eq(orgMemberships.tenantId, auth.tenantId)));
    return memberships;
  });
}

function buildInstallCommand(type: string, botId: string, botKey: string, wsUrl: string) {
  if (type === "hermes") {
    return `hermes plugins install nativeoffice/hermes --yes-deps --enable && echo "NATIVEOFFICE_BOT_ID=${botId}\nNATIVEOFFICE_BOT_KEY=${botKey}\nNATIVEOFFICE_WS_URL=${wsUrl}" >> ~/.hermes/.env`;
  }
  if (type === "cursor") {
    return [
      `# PowerShell — 先确保已 SDK 登录: pnpm --filter @nativeoffice/plugin-cursor login`,
      `$env:NATIVEOFFICE_WS_URL='${wsUrl}'`,
      `$env:NATIVEOFFICE_BOT_ID='${botId}'`,
      `$env:NATIVEOFFICE_BOT_KEY='${botKey}'`,
      `$env:CURSOR_CWD='E:\\ai-native'`,
      `$env:CURSOR_MODEL='composer-2.5'`,
      `$env:CURSOR_REPLY_MODE='sdk'`,
      `node E:\\ai-native\\plugins\\cursor\\dist\\bridge.js`,
    ].join("\n");
  }
  return `npx @nativeoffice/bridge-${type} install --bot-id ${botId} --bot-key ${botKey} --ws ${wsUrl}`;
}
