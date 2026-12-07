import type { FastifyInstance } from "fastify";
import { eq, and, gt, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../app-context.js";
import { users, tenants, organizations, orgMemberships, invitations, emailOutbox, tenantQuotas, riskRules } from "../db/schema.js";
import { hashPassword, verifyPassword, randomToken, hashSecret } from "../lib/crypto.js";
import { signAccessToken, signRefreshToken } from "../lib/jwt.js";
import { DEFAULT_RISK_RULES } from "../lib/risk.js";
import { writeAudit } from "../services/audit.js";
import { requireAuth } from "../plugins/auth.js";

export async function authRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/bootstrap/status", async () => {
    const existing = await ctx.db.select().from(tenants).limit(1);
    return { needsBootstrap: existing.length === 0 };
  });

  app.post("/api/v1/bootstrap", async (req, reply) => {
    const body = z
      .object({
        orgName: z.string().min(1),
        email: z.string().email(),
        password: z.string().min(8),
        displayName: z.string().min(1),
      })
      .parse(req.body);

    const existing = await ctx.db.select().from(tenants).limit(1);
    if (existing.length) return reply.code(409).send({ error: "ALREADY_BOOTSTRAPPED" });

    const tenantId = ctx.env.DEFAULT_TENANT_ID;
    await ctx.db.insert(tenants).values({ id: tenantId, name: body.orgName });
    const passwordHash = await hashPassword(body.password);
    const [user] = await ctx.db
      .insert(users)
      .values({
        tenantId,
        email: body.email.toLowerCase(),
        passwordHash,
        displayName: body.displayName,
        isBootstrapOwner: true,
      })
      .returning();
    const [org] = await ctx.db.insert(organizations).values({ tenantId, name: body.orgName }).returning();
    await ctx.db.insert(orgMemberships).values({
      tenantId,
      orgId: org!.id,
      userId: user!.id,
      role: "owner",
    });
    await ctx.db.insert(tenantQuotas).values({ tenantId });
    for (const rule of DEFAULT_RISK_RULES) {
      await ctx.db.insert(riskRules).values({
        tenantId,
        name: rule.name,
        toolName: rule.toolName ?? null,
        commandRegex: rule.commandRegex ?? null,
        pathPrefix: rule.pathPrefix ?? null,
        level: rule.level,
        enabled: rule.enabled,
      });
    }

    await writeAudit(ctx.db, {
      tenantId,
      action: "bootstrap.create",
      actorUserId: user!.id,
      resourceType: "tenant",
      resourceId: tenantId,
    });

    const accessToken = await signAccessToken(ctx.env.JWT_SECRET, {
      sub: user!.id,
      tenantId,
      email: user!.email,
    });
    const refreshToken = await signRefreshToken(ctx.env.JWT_REFRESH_SECRET, {
      sub: user!.id,
      tenantId,
    });
    return { accessToken, refreshToken, user: { id: user!.id, email: user!.email, displayName: user!.displayName }, org };
  });

  app.post("/api/v1/auth/register", async (req, reply) => {
    const body = z
      .object({
        email: z.string().email(),
        password: z.string().min(8),
        displayName: z.string().min(1),
        inviteToken: z.string().min(1).max(256),
      })
      .parse(req.body);

    const tenantId = ctx.env.DEFAULT_TENANT_ID;
    const tenant = await ctx.db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!tenant.length) return reply.code(400).send({ error: "BOOTSTRAP_REQUIRED" });

    const email = body.email.toLowerCase();
    const usableInvite = () => and(
      eq(invitations.tenantId, tenantId), eq(invitations.email, email), eq(invitations.token, body.inviteToken),
      gt(invitations.expiresAt, new Date()), gt(invitations.maxUses, invitations.usedCount),
    );
    const [existingInvite] = await ctx.db.select({ id: invitations.id }).from(invitations).where(usableInvite()).limit(1);
    if (!existingInvite) return reply.code(403).send({ error: "INVALID_INVITATION" });
    const passwordHash = await hashPassword(body.password);
    const userId = await ctx.db.transaction(async (tx) => {
      const [inv] = await tx.update(invitations).set({ usedCount: sql`${invitations.usedCount} + 1` })
        .where(and(eq(invitations.id, existingInvite.id), usableInvite())).returning();
      if (!inv) return null;
      const [user] = await tx.insert(users).values({ tenantId, email, passwordHash, displayName: body.displayName })
        .returning({ id: users.id });
      await tx.insert(orgMemberships).values({ tenantId, orgId: inv.orgId, userId: user!.id, role: inv.role });
      await tx.insert(emailOutbox).values({
        tenantId, toEmail: email, subject: "欢迎加入 NativeOffice", body: `你好 ${body.displayName}，账号已创建。`,
      });
      return user!.id;
    });
    if (!userId) return reply.code(403).send({ error: "INVALID_INVITATION" });
    return { ok: true, userId };
  });

  app.post("/api/v1/auth/login", async (req, reply) => {
    const body = z.object({ email: z.string().email().max(254), password: z.string().max(1024) }).parse(req.body);
    const tenantId = ctx.env.DEFAULT_TENANT_ID;
    const windowSeconds = 300;
    const window = Math.floor(Date.now() / (windowSeconds * 1000));
    const ipKey = `login:ip:${req.ip}:${window}`;
    const accountKey = `login:account:${tenantId}:${hashSecret(body.email.toLowerCase())}:${window}`;
    const [ipAttempts, accountAttempts] = await ctx.redis.multi()
      .incr(ipKey).expire(ipKey, windowSeconds)
      .incr(accountKey).expire(accountKey, windowSeconds).exec();
    if (typeof ipAttempts !== "number" || typeof accountAttempts !== "number") {
      return reply.code(503).send({ error: "LOGIN_TEMPORARILY_UNAVAILABLE" });
    }
    if (ipAttempts > 50 || accountAttempts > 10) {
      return reply.header("Retry-After", String(windowSeconds)).code(429).send({ error: "TOO_MANY_LOGIN_ATTEMPTS" });
    }
    reply.header("Cache-Control", "no-store");
    const found = await ctx.db
      .select()
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.email, body.email.toLowerCase())))
      .limit(1);
    const user = found[0];
    if (!user || !(await verifyPassword(user.passwordHash, body.password))) {
      return reply.code(401).send({ error: "INVALID_CREDENTIALS" });
    }
    const sessionId = randomToken(16);
    await ctx.redis.set(`session:web:${user.id}`, sessionId, { EX: 60 * 60 * 24 * 30 });
    const accessToken = await signAccessToken(ctx.env.JWT_SECRET, {
      sub: user.id,
      tenantId: user.tenantId,
      email: user.email,
      sid: sessionId,
    });
    const refreshToken = await signRefreshToken(ctx.env.JWT_REFRESH_SECRET, {
      sub: user.id,
      tenantId: user.tenantId,
      sid: sessionId,
    });
    return {
      accessToken,
      refreshToken,
      user: { id: user.id, email: user.email, displayName: user.displayName },
    };
  });

  app.get("/api/v1/me", async (req) => {
    const auth = requireAuth(req);
    const found = await ctx.db.select().from(users).where(eq(users.id, auth.userId)).limit(1);
    return found[0]
      ? { id: found[0].id, email: found[0].email, displayName: found[0].displayName, tenantId: found[0].tenantId }
      : null;
  });
}
