import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../app-context.js";
import { files } from "../db/schema.js";
import { requireAuth } from "../plugins/auth.js";
import { putObject, signedGetUrl } from "../lib/s3.js";
import { localPut, localSignedUrl, localRead } from "../lib/local-files.js";
import { randomToken } from "../lib/crypto.js";

const ALLOWED = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
  "text/plain",
  "application/zip",
  "application/x-7z-compressed",
  "audio/mpeg",
  "audio/wav",
  "video/mp4",
]);

async function storeObject(ctx: AppContext, key: string, buf: Buffer, mime: string) {
  try {
    await putObject(ctx.s3, ctx.env.S3_BUCKET, key, buf, mime);
    return "s3" as const;
  } catch {
    await localPut(key, buf);
    return "local" as const;
  }
}

export async function fileRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/api/v1/files", async (req, reply) => {
    const auth = requireAuth(req);
    const data = await req.file();
    if (!data) return reply.code(400).send({ error: "NO_FILE" });
    const buf = await data.toBuffer();
    if (buf.length > 100 * 1024 * 1024) return reply.code(400).send({ error: "TOO_LARGE" });
    const mime = data.mimetype;
    if (!ALLOWED.has(mime)) return reply.code(400).send({ error: "MIME_NOT_ALLOWED" });

    const key = `${auth.tenantId}/${randomToken(12)}-${data.filename}`;
    const backend = await storeObject(ctx, key, buf, mime);
    const [row] = await ctx.db
      .insert(files)
      .values({
        tenantId: auth.tenantId,
        objectKey: key,
        filename: data.filename,
        mime,
        size: buf.length,
        uploadedByUserId: auth.userId,
        scanned: backend === "local",
      })
      .returning();
    return { ...row, storage: backend };
  });

  app.get("/api/v1/files/:id/url", async (req) => {
    requireAuth(req);
    const { id } = req.params as { id: string };
    const { eq } = await import("drizzle-orm");
    const rows = await ctx.db.select().from(files).where(eq(files.id, id)).limit(1);
    const f = rows[0];
    if (!f) return { error: "NOT_FOUND" };
    try {
      const url = await signedGetUrl(ctx.s3, ctx.env.S3_BUCKET, f.objectKey, 600);
      return { url, expiresIn: 600 };
    } catch {
      const url = await localSignedUrl(f.objectKey, 600);
      return { url, expiresIn: 600, storage: "local" };
    }
  });

  app.get("/api/v1/local-files", async (req, reply) => {
    const q = z.object({ key: z.string(), exp: z.string(), sig: z.string() }).parse(req.query);
    if (Number(q.exp) < Date.now()) return reply.code(401).send({ error: "EXPIRED" });
    const buf = await localRead(q.key);
    return reply.type("application/octet-stream").send(buf);
  });

  app.post("/api/v1/internal/files", async (req, reply) => {
    const body = z
      .object({
        tenantId: z.string(),
        botId: z.string(),
        filename: z.string(),
        mime: z.string(),
        contentBase64: z.string(),
      })
      .parse(req.body);
    if (!ALLOWED.has(body.mime)) return reply.code(400).send({ error: "MIME_NOT_ALLOWED" });
    const buf = Buffer.from(body.contentBase64, "base64");
    if (buf.length > 100 * 1024 * 1024) return reply.code(400).send({ error: "TOO_LARGE" });
    const key = `${body.tenantId}/agent/${randomToken(12)}-${body.filename}`;
    await storeObject(ctx, key, buf, body.mime);
    const [row] = await ctx.db
      .insert(files)
      .values({
        tenantId: body.tenantId,
        objectKey: key,
        filename: body.filename,
        mime: body.mime,
        size: buf.length,
      })
      .returning();
    return row;
  });
}
