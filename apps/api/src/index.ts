import Fastify from "fastify";
import { ZodError } from "zod";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import { createClient } from "redis";
import { loadEnv } from "@nativeoffice/config";
import { createDb } from "./db/client.js";
import { connectNats } from "./lib/nats.js";
import { createS3, ensureBucket } from "./lib/s3.js";
import type { AppContext } from "./app-context.js";
import { registerAuth } from "./plugins/auth.js";
import { authRoutes } from "./routes/auth.js";
import { agentRoutes } from "./routes/agents.js";
import { conversationRoutes } from "./routes/conversations.js";
import { approvalRoutes } from "./routes/approvals.js";
import { spaceRoutes } from "./routes/spaces.js";
import { adminRoutes } from "./routes/admin.js";
import { integrationRoutes } from "./routes/integrations.js";
import { gatewayIngestRoutes } from "./routes/gateway-ingest.js";
import { fileRoutes } from "./routes/files.js";
import { schedulerRoutes } from "./routes/scheduler.js";
import { meRoutes } from "./routes/me.js";

async function main() {
  const env = loadEnv(process.env);
  const { db } = createDb(env.DATABASE_URL);
  const { nc, js } = await connectNats(env.NATS_URL);
  const redis = createClient({ url: env.REDIS_URL });
  await redis.connect();
  const s3 = createS3(env);
  try {
    await ensureBucket(s3, env.S3_BUCKET);
  } catch (err) {
    console.warn("S3 bucket ensure failed (continuing):", err);
  }

  const ctx: AppContext = { env, db, nc, js, s3, redis: redis as AppContext["redis"] };

  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });
  await app.register(multipart, { limits: { fileSize: 110 * 1024 * 1024 } });
  await registerAuth(app, ctx);

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: "INVALID_INPUT", fields: err.issues.map((issue) => issue.path.join(".")) });
    }
    const e = err as Error & { statusCode?: number; code?: string };
    const status = e.statusCode ?? 500;
    if (status >= 500) {
      _req.log.error({ statusCode: status, code: e.code, route: _req.routeOptions.url }, "Request failed");
      return reply.code(status).send({ error: "INTERNAL_ERROR" });
    }
    return reply.code(status).send({ error: e.message });
  });

  app.get("/healthz", async () => ({ ok: true, service: "api" }));

  await authRoutes(app, ctx);
  await agentRoutes(app, ctx);
  await conversationRoutes(app, ctx);
  await approvalRoutes(app, ctx);
  await spaceRoutes(app, ctx);
  await adminRoutes(app, ctx);
  await integrationRoutes(app, ctx);
  await gatewayIngestRoutes(app, ctx);
  await fileRoutes(app, ctx);
  await schedulerRoutes(app, ctx);
  await meRoutes(app, ctx);

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
