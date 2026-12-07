import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../app-context.js";
import {
  auditEvents,
  featureFlags,
  invitations,
  orgMemberships,
  organizations,
  releaseArtifacts,
  riskRules,
  tenantQuotas,
  usageCounters,
} from "../db/schema.js";
import { requireAuth } from "../plugins/auth.js";
import { randomToken } from "../lib/crypto.js";
import { writeAudit } from "../services/audit.js";

async function requireOwner(ctx: AppContext, userId: string, tenantId: string, orgId?: string, ownerOnly = false) {
  const rows = await ctx.db
    .select()
    .from(orgMemberships)
    .where(and(eq(orgMemberships.userId, userId), eq(orgMemberships.tenantId, tenantId),
      orgId ? eq(orgMemberships.orgId, orgId) : undefined));
  if (!rows.some((r) => r.role === "owner" || (!ownerOnly && r.role === "admin"))) {
    const err = new Error("Forbidden");
    (err as Error & { statusCode: number }).statusCode = 403;
    throw err;
  }
}

export async function adminRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/admin/settings", async (req) => {
    const auth = requireAuth(req);
    await requireOwner(ctx, auth.userId, auth.tenantId);
    const quotas = await ctx.db.select().from(tenantQuotas).where(eq(tenantQuotas.tenantId, auth.tenantId));
    const flags = await ctx.db.select().from(featureFlags).where(eq(featureFlags.tenantId, auth.tenantId));
    const memberships = await ctx.db.select({ org: organizations, role: orgMemberships.role }).from(orgMemberships)
      .innerJoin(organizations, and(eq(organizations.id, orgMemberships.orgId), eq(organizations.tenantId, auth.tenantId)))
      .where(and(eq(orgMemberships.tenantId, auth.tenantId), eq(orgMemberships.userId, auth.userId)));
    const orgs = memberships.filter(({ role }) => role === "owner" || role === "admin").map(({ org }) => org);
    return {
      multiTenant: ctx.env.MULTI_TENANT,
      schedulerConfigured: Boolean(ctx.env.SCHEDULER_LLM_BASE_URL && ctx.env.SCHEDULER_LLM_API_KEY),
      quotas: quotas[0] ?? null,
      flags,
      organizations: orgs,
      publicWsUrl: ctx.env.PUBLIC_WS_URL,
      publicApiUrl: ctx.env.PUBLIC_API_URL,
    };
  });

  app.patch("/api/v1/admin/orgs/:id/timezone", async (req) => {
    const auth = requireAuth(req);
    await requireOwner(ctx, auth.userId, auth.tenantId);
    const { id } = req.params as { id: string };
    const body = z.object({ timezone: z.string().min(1) }).parse(req.body);
    await ctx.db.update(organizations).set({ timezone: body.timezone, updatedAt: new Date() }).where(eq(organizations.id, id));
    return { ok: true };
  });

  app.post("/api/v1/admin/invitations", async (req, reply) => {
    const auth = requireAuth(req);
    const body = z
      .object({
        orgId: z.string().uuid(),
        email: z.string().email(),
        role: z.enum(["owner", "admin", "member", "approver", "guest"]).default("member"),
        maxUses: z.number().int().positive().default(1),
        expiresInHours: z.number().default(72),
      })
      .parse(req.body);
    await requireOwner(ctx, auth.userId, auth.tenantId, body.orgId, body.role === "owner" || body.role === "admin");
    reply.header("Cache-Control", "no-store");
    const token = randomToken(18);
    const [inv] = await ctx.db
      .insert(invitations)
      .values({
        tenantId: auth.tenantId,
        orgId: body.orgId,
        email: body.email.toLowerCase(),
        role: body.role,
        token,
        maxUses: body.maxUses,
        expiresAt: new Date(Date.now() + body.expiresInHours * 3600 * 1000),
        createdBy: auth.userId,
      })
      .returning();
    await writeAudit(ctx.db, {
      tenantId: auth.tenantId,
      action: "invitation.create",
      actorUserId: auth.userId,
      resourceType: "invitation",
      resourceId: inv!.id,
    });
    return { invitation: inv, acceptUrl: `${ctx.env.PUBLIC_API_URL}/invite/${token}` };
  });

  app.get("/api/v1/admin/audit", async (req) => {
    const auth = requireAuth(req);
    await requireOwner(ctx, auth.userId, auth.tenantId);
    return ctx.db.select().from(auditEvents).where(eq(auditEvents.tenantId, auth.tenantId)).limit(200);
  });

  app.get("/api/v1/admin/risk-rules", async (req) => {
    const auth = requireAuth(req);
    await requireOwner(ctx, auth.userId, auth.tenantId);
    return ctx.db.select().from(riskRules).where(eq(riskRules.tenantId, auth.tenantId));
  });

  app.put("/api/v1/admin/risk-rules", async (req) => {
    const auth = requireAuth(req);
    await requireOwner(ctx, auth.userId, auth.tenantId);
    const body = z
      .object({
        rules: z.array(
          z.object({
            name: z.string(),
            toolName: z.string().optional(),
            commandRegex: z.string().optional(),
            pathPrefix: z.string().optional(),
            level: z.enum(["L1", "L2", "L3"]),
            enabled: z.boolean().default(true),
          }),
        ),
      })
      .parse(req.body);
    // replace-all simple strategy for private deploy
    const existing = await ctx.db.select().from(riskRules).where(eq(riskRules.tenantId, auth.tenantId));
    for (const r of existing) await ctx.db.delete(riskRules).where(eq(riskRules.id, r.id));
    for (const r of body.rules) {
      await ctx.db.insert(riskRules).values({
        tenantId: auth.tenantId,
        name: r.name,
        toolName: r.toolName,
        commandRegex: r.commandRegex,
        pathPrefix: r.pathPrefix,
        level: r.level,
        enabled: r.enabled,
      });
    }
    await writeAudit(ctx.db, {
      tenantId: auth.tenantId,
      action: "risk_rules.replace",
      actorUserId: auth.userId,
      detail: { count: body.rules.length },
    });
    return { ok: true };
  });

  app.get("/api/v1/admin/usage", async (req) => {
    const auth = requireAuth(req);
    await requireOwner(ctx, auth.userId, auth.tenantId);
    return ctx.db.select().from(usageCounters).where(eq(usageCounters.tenantId, auth.tenantId));
  });

  app.post("/api/v1/admin/releases", async (req) => {
    const auth = requireAuth(req);
    await requireOwner(ctx, auth.userId, auth.tenantId);
    const body = z
      .object({
        platform: z.enum(["windows", "macos", "android", "ios"]),
        version: z.string(),
        url: z.string(),
        sha256: z.string().optional(),
      })
      .parse(req.body);
    const [row] = await ctx.db
      .insert(releaseArtifacts)
      .values({
        tenantId: auth.tenantId,
        platform: body.platform,
        version: body.version,
        url: body.url,
        sha256: body.sha256,
      })
      .returning();
    return row;
  });
}
