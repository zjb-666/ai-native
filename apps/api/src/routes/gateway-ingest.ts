import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../app-context.js";
import { agentOutbox, agentRuns, agents, messages } from "../db/schema.js";
import { publish } from "../lib/nats.js";

/** Gateway → API callbacks for stream persistence & fanout */
export async function gatewayIngestRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/api/v1/internal/gateway/stream-partial", async (req) => {
    const body = z
      .object({
        runId: z.string(),
        conversationId: z.string().uuid(),
        tenantId: z.string(),
        botId: z.string(),
        textDelta: z.string(),
        thinking: z.boolean().nullish(),
      })
      .parse(req.body);

    const throttleKey = `stream:${body.runId}`;
    const last = await ctx.redis.get(throttleKey);
    const now = Date.now();
    const shouldPersist = !last || now - Number(last) >= 500;

    const runs = await ctx.db.select().from(agentRuns).where(eq(agentRuns.id, body.runId)).limit(1);
    const run = runs[0];
    const nextBody = `${run?.streamingBody ?? ""}${body.textDelta}`;
    if (shouldPersist && run) {
      await ctx.db
        .update(agentRuns)
        .set({ streamingBody: nextBody, updatedAt: new Date() })
        .where(eq(agentRuns.id, body.runId));
      await ctx.redis.set(throttleKey, String(now), { EX: 3600 });
    }

    await publish(ctx.nc, "no.event.conversation", {
      type: "stream.partial",
      conversationId: body.conversationId,
      runId: body.runId,
      textDelta: body.textDelta,
      thinking: body.thinking,
      streamingBody: nextBody,
    });
    return { ok: true, persisted: shouldPersist };
  });

  app.post("/api/v1/internal/gateway/stream-final", async (req) => {
    const body = z
      .object({
        runId: z.string(),
        conversationId: z.string().uuid(),
        tenantId: z.string(),
        botId: z.string(),
        text: z.string(),
        fileIds: z.array(z.string()).nullish(),
      })
      .parse(req.body);

    const agentRows = await ctx.db.select().from(agents).where(eq(agents.botId, body.botId)).limit(1);
    const agent = agentRows[0];
    const [msg] = await ctx.db
      .insert(messages)
      .values({
        tenantId: body.tenantId,
        conversationId: body.conversationId,
        senderAgentId: agent?.id,
        type: "text",
        text: body.text,
        fileIds: body.fileIds ?? [],
        runId: body.runId,
      })
      .returning();

    await ctx.db
      .update(agentRuns)
      .set({ status: "finished", streamingBody: body.text, updatedAt: new Date() })
      .where(eq(agentRuns.id, body.runId));

    await ctx.db
      .update(agentOutbox)
      .set({ status: "delivered", updatedAt: new Date() })
      .where(eq(agentOutbox.runId, body.runId));

    await publish(ctx.nc, "no.event.conversation", {
      type: "message.created",
      conversationId: body.conversationId,
      message: msg,
    });
    await publish(ctx.nc, "no.agent.run.finished", { runId: body.runId, conversationId: body.conversationId });
    return { message: msg };
  });

  app.get("/api/v1/internal/outbox/:botId", async (req) => {
    const { botId } = req.params as { botId: string };
    const rows = await ctx.db.select().from(agentOutbox).where(eq(agentOutbox.botId, botId)).limit(50);
    return rows.filter((r) => r.status === "pending" || r.status === "queued_offline");
  });

  app.post("/api/v1/internal/outbox/ack", async (req) => {
    const body = z
      .object({
        runId: z.string(),
        status: z.enum(["delivered", "failed"]).default("delivered"),
      })
      .parse(req.body);
    await ctx.db
      .update(agentOutbox)
      .set({ status: body.status, updatedAt: new Date() })
      .where(eq(agentOutbox.runId, body.runId));
    return { ok: true };
  });
}
