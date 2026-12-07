import type { Db } from "../db/client.js";
import { auditEvents } from "../db/schema.js";

export async function writeAudit(
  db: Db,
  input: {
    tenantId: string;
    action: string;
    traceId?: string;
    actorUserId?: string;
    actorAgentId?: string;
    resourceType?: string;
    resourceId?: string;
    detail?: Record<string, unknown>;
  },
) {
  await db.insert(auditEvents).values({
    tenantId: input.tenantId,
    action: input.action,
    traceId: input.traceId,
    actorUserId: input.actorUserId,
    actorAgentId: input.actorAgentId,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    detail: input.detail ?? {},
  });
}
