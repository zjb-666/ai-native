import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { findMemberSpace } from "./spaces.js";
import { z } from "zod";
import { nanoid } from "nanoid";
import type { AppContext } from "../app-context.js";
import { agents, tasks, usageCounters } from "../db/schema.js";
import { requireAuth } from "../plugins/auth.js";
import { publish } from "../lib/nats.js";

export async function schedulerRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/api/v1/scheduler/decompose", async (req, reply) => {
    const auth = requireAuth(req);
    if (!ctx.env.SCHEDULER_LLM_BASE_URL || !ctx.env.SCHEDULER_LLM_API_KEY) {
      return reply.code(503).send({ error: "SCHEDULER_LLM_NOT_CONFIGURED" });
    }
    const body = z
      .object({
        spaceId: z.string().uuid(),
        goal: z.string().trim().min(1).max(2000),
        conversationId: z.string().uuid().optional(),
      })
      .parse(req.body);

    if (!await findMemberSpace(ctx, auth, body.spaceId)) return reply.code(404).send({ error: "NOT_FOUND" });

    const period = new Date().toISOString().slice(0, 10);
    const usage = await ctx.db.select().from(usageCounters).where(eq(usageCounters.tenantId, auth.tenantId));
    const today = usage.find((u) => u.period === period);
    if ((today?.schedulerTokens ?? 0) >= ctx.env.SCHEDULER_DAILY_TOKEN_CAP) {
      return reply.code(429).send({ error: "SCHEDULER_DAILY_TOKEN_CAP" });
    }

    await publish(ctx.nc, "no.scheduler.decompose", {
      tenantId: auth.tenantId,
      userId: auth.userId,
      spaceId: body.spaceId,
      goal: body.goal,
      conversationId: body.conversationId,
      requestId: nanoid(10),
    });

    // synchronous lightweight fallback plan when worker echoes later
    const available = await ctx.db.select().from(agents).where(eq(agents.tenantId, auth.tenantId));
    const plan = [
      { title: `调研：${body.goal}`, capability: "code" },
      { title: `实现：${body.goal}`, capability: "code" },
      { title: `验证：${body.goal}`, capability: "test" },
    ];
    const created = [];
    for (const step of plan) {
      const agent = available.find((a) => (a.capabilities as string[]).includes(step.capability));
      const [task] = await ctx.db
        .insert(tasks)
        .values({
          tenantId: auth.tenantId,
          spaceId: body.spaceId,
          title: step.title,
          description: `由超级智能体从目标拆解：${body.goal}`,
          status: "ready",
          assigneeAgentId: agent?.id,
          linkedConversationId: body.conversationId,
        })
        .returning();
      created.push(task);
    }
    return { plan: created, note: "详细 LLM 拆解由 worker-scheduler 异步增强" };
  });
}
