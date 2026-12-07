import type { FastifyInstance } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import { timingSafeEqual } from "node:crypto";
import { hashSecret } from "../lib/crypto.js";
import { z } from "zod";
import { makeEnvelope } from "@nativeoffice/protocol";
import type { AppContext } from "../app-context.js";
import {
  agents,
  approvalDecisions,
  approvals,
  authWhitelistRules,
  riskRules,
} from "../db/schema.js";
import { requireAuth } from "../plugins/auth.js";
import { classifyRisk } from "../lib/risk.js";
import { resolveApprovers } from "../services/approval-router.js";
import { writeAudit } from "../services/audit.js";
import { publish } from "../lib/nats.js";

export async function approvalRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/approvals", async (req, reply) => {
    const auth = requireAuth(req);
    reply.header("Cache-Control", "no-store");
    const status = (req.query as { status?: string }).status ?? "pending";
    return ctx.db
      .select()
      .from(approvals)
      .where(and(eq(approvals.tenantId, auth.tenantId), eq(approvals.status, status),
        sql`${approvals.routedUserIds} @> ${JSON.stringify([auth.userId])}::jsonb`))
      .orderBy(desc(approvals.createdAt))
      .limit(100);
  });

  app.post("/api/v1/internal/approvals", async (req, reply) => {
    const bearer = req.headers.authorization;
    if (!bearer?.startsWith("Bearer ")) return reply.code(401).send({ error: "UNAUTHORIZED" });
    const body = z
      .object({
        botId: z.string(),
        conversationId: z.string().uuid().optional(),
        taskId: z.string().uuid().optional(),
        runId: z.string(),
        actionType: z.string(),
        actionSummary: z.string(),
        impact: z.string(),
        suggestedLevel: z.enum(["L1", "L2", "L3"]).optional(),
        command: z.string().optional(),
        paths: z.array(z.string()).optional(),
        initiatorUserId: z.string().uuid().optional(),
      })
      .parse(req.body);

    const agentRows = await ctx.db.select().from(agents).where(eq(agents.botId, body.botId)).limit(1);
    const agent = agentRows[0];
    if (!agent || agent.disabled || agent.deletedAt) return reply.code(401).send({ error: "UNAUTHORIZED" });
    const supplied = Buffer.from(hashSecret(bearer.slice(7)), "hex");
    const matchesKey = (hash: string | null) => {
      const expected = Buffer.from(hash ?? "", "hex");
      return expected.length === supplied.length && timingSafeEqual(expected, supplied);
    };
    if (!matchesKey(agent.botKeyHash) && !(agent.botKeyPrevExpiresAt && agent.botKeyPrevExpiresAt.getTime() > Date.now() && matchesKey(agent.botKeyHashPrev))) {
      return reply.code(401).send({ error: "UNAUTHORIZED" });
    }

    const rules = await ctx.db.select().from(riskRules).where(eq(riskRules.tenantId, agent.tenantId));
    const level = classifyRisk(
      {
        actionType: body.actionType,
        command: body.command,
        paths: body.paths,
        suggested: body.suggestedLevel,
      },
      rules,
    );

    if (level === "L1") {
      return { autoApproved: true, riskLevel: level };
    }

    const whitelist = await ctx.db
      .select()
      .from(authWhitelistRules)
      .where(eq(authWhitelistRules.tenantId, agent.tenantId));
    const hit = whitelist.find((w) => {
      if (w.agentId && w.agentId !== agent.id) return false;
      if (w.windowUntil && w.windowUntil.getTime() < Date.now()) return false;
      try {
        return new RegExp(w.pattern, "i").test(body.command ?? body.actionType);
      } catch {
        return false;
      }
    });
    if (hit && level !== "L3") return { autoApproved: true, riskLevel: level, whitelistId: hit.id };

    const routed = resolveApprovers({
      explicitApproverIds: agent.approverUserIds,
      ownerUserId: agent.ownerUserId,
      initiatorUserId: body.initiatorUserId,
      riskLevel: level,
    });

    const expiresAt = new Date(Date.now() + ctx.env.APPROVAL_TTL_SECONDS * 1000);
    const [row] = await ctx.db
      .insert(approvals)
      .values({
        tenantId: agent.tenantId,
        agentId: agent.id,
        conversationId: body.conversationId,
        taskId: body.taskId,
        runId: body.runId,
        actionType: body.actionType,
        actionSummary: body.actionSummary,
        impact: body.impact,
        riskLevel: level,
        command: body.command,
        paths: body.paths ?? [],
        routedUserIds: routed,
        expiresAt,
      })
      .returning();

    await publish(ctx.nc, "no.approval.requested", {
      approval: row,
      notifyUserIds: routed,
    });
    await publish(ctx.nc, "no.notify.push", {
      userIds: routed,
      title: "待审批",
      body: body.actionSummary,
      kind: "approval",
      approvalId: row!.id,
    });

    return { approvalId: row!.id, riskLevel: level, expiresAt };
  });

  app.post("/api/v1/approvals/:id/decide", async (req, reply) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const body = z
      .object({
        decision: z.enum(["approved", "rejected"]),
        confirmL3: z.boolean().optional(),
      })
      .parse(req.body);

    const rows = await ctx.db.select().from(approvals).where(eq(approvals.id, id)).limit(1);
    const approval = rows[0];
    if (!approval || approval.tenantId !== auth.tenantId) return reply.code(404).send({ error: "NOT_FOUND" });
    if (approval.status !== "pending" || approval.expiresAt.getTime() <= Date.now()) {
      return reply.code(409).send({ error: "ALREADY_HANDLED_OR_EXPIRED", status: approval.status });
    }
    if (!(approval.routedUserIds ?? []).includes(auth.userId)) {
      return reply.code(403).send({ error: "NOT_ROUTING_TARGET" });
    }
    if (approval.riskLevel === "L3" && body.decision === "approved" && !body.confirmL3) {
      return reply.code(400).send({ error: "L3_CONFIRM_REQUIRED" });
    }

    await ctx.db.insert(approvalDecisions).values({
      tenantId: auth.tenantId,
      approvalId: id,
      userId: auth.userId,
      decision: body.decision,
    });

    if (approval.requireMode === "require_all" && body.decision === "approved") {
      const decisions = await ctx.db
        .select()
        .from(approvalDecisions)
        .where(eq(approvalDecisions.approvalId, id));
      const approvedIds = new Set(decisions.filter((d) => d.decision === "approved").map((d) => d.userId));
      const need = new Set(approval.routedUserIds ?? []);
      for (const uid of need) if (!approvedIds.has(uid)) return { ok: true, status: "pending_votes" };
    }

    const updated = await ctx.db
      .update(approvals)
      .set({
        status: body.decision,
        decidedBy: auth.userId,
        decidedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
      .returning();
    if (!updated[0]) return reply.code(409).send({ error: "ALREADY_HANDLED_OR_EXPIRED" });

    await writeAudit(ctx.db, {
      tenantId: auth.tenantId,
      action: `approval.${body.decision}`,
      actorUserId: auth.userId,
      resourceType: "approval",
      resourceId: id,
      detail: { riskLevel: approval.riskLevel, summary: approval.actionSummary },
    });

    const agentRows = await ctx.db.select().from(agents).where(eq(agents.id, approval.agentId)).limit(1);
    const botId = agentRows[0]?.botId;
    if (botId) {
      await publish(ctx.nc, "no.message.route", {
        botId,
        envelope: makeEnvelope("approval_result", {
          trace_id: approval.runId ?? id,
          tenant_id: auth.tenantId,
          bot_id: botId,
          run_id: approval.runId ?? undefined,
          session_id: approval.conversationId ?? undefined,
          payload: {
            approval_id: id,
            decision: body.decision,
            decided_by: auth.userId,
          },
        }),
      });
    }
    await publish(ctx.nc, "no.approval.decided", { approvalId: id, decision: body.decision });
    return { ok: true, status: body.decision };
  });
}
