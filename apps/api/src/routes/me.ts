import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../app-context.js";
import { notificationEndpoints } from "../db/schema.js";
import { requireAuth } from "../plugins/auth.js";

export async function meRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/api/v1/me/notification-endpoints", async (req) => {
    const auth = requireAuth(req);
    const body = z
      .object({
        platform: z.enum(["web", "desktop", "fcm", "apns"]),
        token: z.string().min(1).max(4096),
      })
      .parse(req.body);

    const existing = await ctx.db
      .select()
      .from(notificationEndpoints)
      .where(
        and(
          eq(notificationEndpoints.tenantId, auth.tenantId),
          eq(notificationEndpoints.userId, auth.userId),
          eq(notificationEndpoints.platform, body.platform),
        ),
      )
      .limit(1);

    if (existing[0]) {
      const [row] = await ctx.db
        .update(notificationEndpoints)
        .set({ token: body.token, updatedAt: new Date() })
        .where(eq(notificationEndpoints.id, existing[0].id))
        .returning({ id: notificationEndpoints.id, platform: notificationEndpoints.platform });
      return row!;
    }

    const [row] = await ctx.db
      .insert(notificationEndpoints)
      .values({
        tenantId: auth.tenantId,
        userId: auth.userId,
        platform: body.platform,
        token: body.token,
      })
      .returning({ id: notificationEndpoints.id, platform: notificationEndpoints.platform });
    return row!;
  });
}