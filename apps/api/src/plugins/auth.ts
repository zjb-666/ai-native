import type { FastifyInstance, FastifyRequest } from "fastify";
import { verifyToken } from "../lib/jwt.js";
import type { AppContext } from "../app-context.js";

export type AuthUser = {
  userId: string;
  tenantId: string;
  email: string;
};

declare module "fastify" {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

export async function registerAuth(app: FastifyInstance, ctx: AppContext) {
  app.decorateRequest("authUser", undefined);

  app.addHook("preHandler", async (req: FastifyRequest) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) return;
    try {
      const payload = await verifyToken(ctx.env.JWT_SECRET, header.slice(7));
      req.authUser = {
        userId: String(payload.sub),
        tenantId: String(payload.tenantId),
        email: String(payload.email ?? ""),
      };
    } catch {
      /* leave unauthenticated */
    }
  });
}

export function requireAuth(req: FastifyRequest): AuthUser {
  if (!req.authUser) {
    const err = new Error("Unauthorized");
    (err as Error & { statusCode: number }).statusCode = 401;
    throw err;
  }
  return req.authUser;
}
