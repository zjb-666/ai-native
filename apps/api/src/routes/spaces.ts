import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { nanoid } from "nanoid";
import type { AppContext } from "../app-context.js";
import {
  agentInstructions,
  agentRuns,
  agents,
  automations,
  skills,
  spaceMemberships,
  spaces,
  projects,
  orgMemberships,
  organizations,
  taskArtifacts,
  taskComments,
  taskLinks,
  taskStatusEvents,
  tasks,
  workflowTemplates,
} from "../db/schema.js";
import { requireAuth } from "../plugins/auth.js";
import { BUILTIN_WORKFLOW_TEMPLATES } from "../services/templates.js";
import { publish } from "../lib/nats.js";
import { writeAudit } from "../services/audit.js";

export async function hasOrgMembership(ctx: AppContext, auth: { tenantId: string; userId: string }, orgId: string) {
  const [membership] = await ctx.db.select({ id: orgMemberships.id }).from(orgMemberships)
    .innerJoin(organizations, and(eq(organizations.id, orgMemberships.orgId), eq(organizations.tenantId, auth.tenantId))).where(and(
    eq(orgMemberships.tenantId, auth.tenantId), eq(orgMemberships.userId, auth.userId), eq(orgMemberships.orgId, orgId),
  )).limit(1);
  return !!membership;
}

export async function findMemberSpace(ctx: AppContext, auth: { tenantId: string; userId: string }, id: string) {
  const [membership] = await ctx.db.select({ role: spaceMemberships.role }).from(spaceMemberships)
    .innerJoin(spaces, and(eq(spaces.id, spaceMemberships.spaceId), eq(spaces.tenantId, auth.tenantId)))
    .where(and(eq(spaceMemberships.spaceId, id), eq(spaceMemberships.tenantId, auth.tenantId), eq(spaceMemberships.userId, auth.userId))).limit(1);
  return membership;
}

export async function spaceRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/workflow-templates", async () => {
    const dbRows = await ctx.db.select().from(workflowTemplates);
    if (dbRows.length) return dbRows;
    return BUILTIN_WORKFLOW_TEMPLATES;
  });

  app.post("/api/v1/spaces", async (req, reply) => {
    const auth = requireAuth(req);
    const body = z.object({ orgId: z.string().uuid(), name: z.string().trim().min(1).max(200) }).parse(req.body);
    if (!await hasOrgMembership(ctx, auth, body.orgId)) return reply.code(404).send({ error: "NOT_FOUND" });
    const [space] = await ctx.db
      .insert(spaces)
      .values({ tenantId: auth.tenantId, orgId: body.orgId, name: body.name })
      .returning();
    await ctx.db.insert(spaceMemberships).values({
      tenantId: auth.tenantId,
      spaceId: space!.id,
      userId: auth.userId,
      role: "admin",
    });
    return space;
  });

  app.get("/api/v1/spaces", async (req) => {
    const auth = requireAuth(req);
    return ctx.db.select({ id: spaces.id, tenantId: spaces.tenantId, orgId: spaces.orgId, name: spaces.name,
      createdAt: spaces.createdAt, updatedAt: spaces.updatedAt }).from(spaces)
      .innerJoin(spaceMemberships, and(eq(spaceMemberships.spaceId, spaces.id),
        eq(spaceMemberships.tenantId, auth.tenantId), eq(spaceMemberships.userId, auth.userId)))
      .where(eq(spaces.tenantId, auth.tenantId));
  });

  app.post("/api/v1/spaces/:id/projects", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const body = z.object({ name: z.string().min(1) }).parse(req.body);
    const [project] = await ctx.db
      .insert(projects)
      .values({ tenantId: auth.tenantId, spaceId: id, name: body.name })
      .returning();
    return project;
  });

  app.post("/api/v1/spaces/:id/install-template", async (req, reply) => {
    const auth = requireAuth(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const membership = await findMemberSpace(ctx, auth, id);
    if (!membership) return reply.code(404).send({ error: "NOT_FOUND" });
    if (membership.role !== "admin") return reply.code(403).send({ error: "FORBIDDEN" });
    const body = z.object({ templateKey: z.string() }).parse(req.body);
    const tpl = BUILTIN_WORKFLOW_TEMPLATES.find((t) => t.key === body.templateKey);
    if (!tpl) return { error: "TEMPLATE_NOT_FOUND" };
    const definition = tpl.definition as { automations?: Array<Record<string, unknown>> };
    for (const auto of definition.automations ?? []) {
      await ctx.db.insert(automations).values({
        tenantId: auth.tenantId,
        spaceId: id,
        name: `${tpl.name}:${String((auto.trigger as { type?: string })?.type ?? "rule")}`,
        trigger: (auto.trigger as Record<string, unknown>) ?? {},
        actions: (auto.actions as Record<string, unknown>[]) ?? [],
      });
    }
    await ctx.db.insert(agentInstructions).values({
      tenantId: auth.tenantId,
      spaceId: id,
      name: `${tpl.name}-指令草案`,
      bodyMarkdown: [
        "# 边界",
        "- 不做未经授权的产品决策",
        "# 自省",
        "- 给出方案前完成证伪清单",
        "- 净室评审最多 6 轮，失败熔断转人工",
        "# 证据",
        "- 交付必须带可直达证据（diff/screenshot/report）",
        "# 非阻塞播报",
        "- 进展评论可 non_blocking，不等人回复",
      ].join("\n"),
    });
    await writeAudit(ctx.db, {
      tenantId: auth.tenantId,
      action: "space.install_template",
      actorUserId: auth.userId,
      resourceType: "space",
      resourceId: id,
      detail: { templateKey: body.templateKey },
    });
    return { ok: true };
  });

  app.post("/api/v1/spaces/:id/skills", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const body = z
      .object({ name: z.string(), version: z.string().default("1.0.0"), bodyMarkdown: z.string() })
      .parse(req.body);
    const [skill] = await ctx.db
      .insert(skills)
      .values({
        tenantId: auth.tenantId,
        spaceId: id,
        name: body.name,
        version: body.version,
        bodyMarkdown: body.bodyMarkdown,
      })
      .returning();
    return skill;
  });

  app.get("/api/v1/spaces/:id/skills", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    return ctx.db
      .select()
      .from(skills)
      .where(and(eq(skills.spaceId, id), eq(skills.tenantId, auth.tenantId)));
  });

  app.post("/api/v1/tasks", async (req) => {
    const auth = requireAuth(req);
    const body = z
      .object({
        spaceId: z.string().uuid(),
        projectId: z.string().uuid().optional(),
        title: z.string().min(1),
        description: z.string().optional(),
        acceptance: z.string().optional(),
        assigneeAgentId: z.string().uuid().optional(),
        assigneeUserId: z.string().uuid().optional(),
        linkedConversationId: z.string().uuid().optional(),
        repoUrl: z.string().optional(),
        baseBranch: z.string().optional(),
        workspaceMode: z.enum(["worktree", "branch", "local"]).optional(),
        parentTaskId: z.string().uuid().optional(),
      })
      .parse(req.body);

    const [task] = await ctx.db
      .insert(tasks)
      .values({
        tenantId: auth.tenantId,
        spaceId: body.spaceId,
        projectId: body.projectId,
        parentTaskId: body.parentTaskId,
        title: body.title,
        description: body.description,
        acceptance: body.acceptance,
        assigneeAgentId: body.assigneeAgentId,
        assigneeUserId: body.assigneeUserId,
        linkedConversationId: body.linkedConversationId,
        repoUrl: body.repoUrl,
        baseBranch: body.baseBranch,
        workspaceMode: body.workspaceMode ?? "branch",
        status: "backlog",
      })
      .returning();

    await ctx.db.insert(taskStatusEvents).values({
      tenantId: auth.tenantId,
      taskId: task!.id,
      fromStatus: null,
      toStatus: "backlog",
      actorUserId: auth.userId,
    });
    return task;
  });

  app.get("/api/v1/spaces/:id/tasks", async (req, reply) => {
    const auth = requireAuth(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    if (!await findMemberSpace(ctx, auth, id)) return reply.code(404).send({ error: "NOT_FOUND" });
    return ctx.db.select().from(tasks).where(and(eq(tasks.spaceId, id), eq(tasks.tenantId, auth.tenantId)));
  });

  app.patch("/api/v1/tasks/:id/status", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const body = z
      .object({
        status: z.string(),
        automationRunId: z.string().uuid().optional(),
      })
      .parse(req.body);
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    const task = rows[0];
    if (!task || task.tenantId !== auth.tenantId) return { error: "NOT_FOUND" };

    await ctx.db.update(tasks).set({ status: body.status, updatedAt: new Date() }).where(eq(tasks.id, id));
    await ctx.db.insert(taskStatusEvents).values({
      tenantId: auth.tenantId,
      taskId: id,
      fromStatus: task.status,
      toStatus: body.status,
      automationRunId: body.automationRunId,
      actorUserId: auth.userId,
    });
    await publish(ctx.nc, "no.task.status_changed", {
      taskId: id,
      spaceId: task.spaceId,
      from: task.status,
      to: body.status,
      tenantId: auth.tenantId,
      automationRunId: body.automationRunId,
    });
    return { ok: true };
  });

  app.post("/api/v1/tasks/:id/comments", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const body = z
      .object({ body: z.string().min(1), nonBlocking: z.boolean().optional() })
      .parse(req.body);
    const [comment] = await ctx.db
      .insert(taskComments)
      .values({
        tenantId: auth.tenantId,
        taskId: id,
        authorUserId: auth.userId,
        body: body.body,
        nonBlocking: body.nonBlocking ?? false,
      })
      .returning();
    return comment;
  });

  app.post("/api/v1/tasks/:id/artifacts", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const body = z
      .object({
        type: z.string(),
        url: z.string().optional(),
        fileId: z.string().uuid().optional(),
        meta: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(req.body);
    const [art] = await ctx.db
      .insert(taskArtifacts)
      .values({
        tenantId: auth.tenantId,
        taskId: id,
        type: body.type,
        url: body.url,
        fileId: body.fileId,
        meta: body.meta ?? {},
      })
      .returning();
    return art;
  });

  app.post("/api/v1/tasks/:id/links", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const body = z.object({ type: z.string(), url: z.string().url(), label: z.string().optional() }).parse(req.body);
    const [link] = await ctx.db
      .insert(taskLinks)
      .values({
        tenantId: auth.tenantId,
        taskId: id,
        type: body.type,
        url: body.url,
        label: body.label,
      })
      .returning();
    return link;
  });

  app.post("/api/v1/tasks/:id/dispatch", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    const task = rows[0];
    if (!task?.assigneeAgentId) return { error: "NO_ASSIGNEE_AGENT" };
    const agentRows = await ctx.db.select().from(agents).where(eq(agents.id, task.assigneeAgentId)).limit(1);
    const agent = agentRows[0];
    if (!agent) return { error: "AGENT_NOT_FOUND" };

    const spaceSkills = await ctx.db.select().from(skills).where(eq(skills.spaceId, task.spaceId));
    const instructions = await ctx.db
      .select()
      .from(agentInstructions)
      .where(eq(agentInstructions.spaceId, task.spaceId));
    const runId = `run_${nanoid(12)}`;
    const skillPins = Object.fromEntries(spaceSkills.map((s) => [s.name, s.version]));
    await ctx.db.insert(agentRuns).values({
      id: runId,
      tenantId: auth.tenantId,
      agentId: agent.id,
      taskId: task.id,
      status: "running",
      skillPins,
    });

    const envelopeContext = {
      task: {
        id: task.id,
        title: task.title,
        description: task.description,
        acceptance: task.acceptance,
        repoUrl: task.repoUrl,
        baseBranch: task.baseBranch,
        workspaceMode: task.workspaceMode,
        branchName: `no/${task.id}`,
      },
      skills: spaceSkills.map((s) => ({ name: s.name, version: s.version, body: s.bodyMarkdown })),
      instructions: instructions.map((i) => i.bodyMarkdown),
    };

    await publish(ctx.nc, "no.message.route", {
      botId: agent.botId,
      envelope: {
        protocol_version: 1,
        type: "inbound_user",
        trace_id: runId,
        tenant_id: auth.tenantId,
        bot_id: agent.botId,
        task_id: task.id,
        run_id: runId,
        ts: new Date().toISOString(),
        payload: {
          conversation_id: task.linkedConversationId,
          message_id: runId,
          text: `执行任务：${task.title}\n\n${task.description ?? ""}`,
          context: envelopeContext,
        },
      },
    });
    return { runId, skillPins };
  });

  app.get("/api/v1/tasks/:id", async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    const task = rows[0];
    if (!task || task.tenantId !== auth.tenantId) return { error: "NOT_FOUND" };
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, id));
    const artifacts = await ctx.db.select().from(taskArtifacts).where(eq(taskArtifacts.taskId, id));
    const links = await ctx.db.select().from(taskLinks).where(eq(taskLinks.taskId, id));
    return { task, comments, artifacts, links };
  });
}
