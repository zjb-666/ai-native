import pg from "pg";
import { connect, StringCodec } from "nats";
import { loadEnv } from "@nativeoffice/config";
import { randomBytes } from "node:crypto";

const sc = StringCodec();

type StatusEvent = {
  taskId: string;
  spaceId: string;
  from: string;
  to: string;
  tenantId: string;
  automationRunId?: string;
};

type AutomationRow = {
  id: string;
  tenant_id: string;
  space_id: string;
  name: string;
  enabled: boolean;
  trigger: { type?: string; to?: string };
  actions: Array<Record<string, unknown>>;
  max_fires_per_hour: number;
};

type TaskRow = {
  id: string;
  tenant_id: string;
  space_id: string;
  title: string;
  description: string | null;
  acceptance: string | null;
  repo_url: string | null;
  base_branch: string | null;
  workspace_mode: string;
  linked_conversation_id: string | null;
};

type AgentRow = {
  id: string;
  bot_id: string;
  capabilities: string[];
};

function newRunId() {
  return `run_${randomBytes(6).toString("hex")}`;
}

function matchesTrigger(trigger: AutomationRow["trigger"], toStatus: string) {
  return trigger?.type === "task_status" && String(trigger.to ?? "") === toStatus;
}

async function firesInLastHour(pool: pg.Pool, automationId: string): Promise<number> {
  const r = await pool.query(
    `select count(*)::int as c from automation_runs
     where automation_id = $1 and created_at > now() - interval '1 hour'`,
    [automationId],
  );
  return r.rows[0]?.c ?? 0;
}

async function findAgent(pool: pg.Pool, tenantId: string, spaceId: string, capability: string): Promise<AgentRow | null> {
  const r = await pool.query<AgentRow>(
    `select id, bot_id, capabilities from agents
     where tenant_id = $1
       and disabled = false
       and deleted_at is null
       and (space_id = $2 or space_id is null)
       and capabilities @> $3::jsonb
     order by online desc, last_seen_at desc nulls last
     limit 1`,
    [tenantId, spaceId, JSON.stringify([capability])],
  );
  return r.rows[0] ?? null;
}

async function loadTask(pool: pg.Pool, taskId: string): Promise<TaskRow | null> {
  const r = await pool.query<TaskRow>(
    `select id, tenant_id, space_id, title, description, acceptance, repo_url, base_branch, workspace_mode, linked_conversation_id
     from tasks where id = $1 limit 1`,
    [taskId],
  );
  return r.rows[0] ?? null;
}

async function executeAssignAgent(
  pool: pg.Pool,
  nc: Awaited<ReturnType<typeof connect>>,
  event: StatusEvent,
  action: Record<string, unknown>,
  automationRunId: string,
) {
  const capability = String(action.capability ?? "code");
  const agent = await findAgent(pool, event.tenantId, event.spaceId, capability);
  if (!agent) {
    console.warn("no agent for capability", capability, event.spaceId);
    await pool.query(`update automation_runs set status = $2, detail = detail || $3::jsonb, updated_at = now() where id = $1`, [
      automationRunId,
      "failed",
      JSON.stringify({ error: "NO_AGENT", capability }),
    ]);
    return;
  }

  await pool.query(`update tasks set assignee_agent_id = $2, updated_at = now() where id = $1`, [event.taskId, agent.id]);

  const task = await loadTask(pool, event.taskId);
  if (!task) return;

  const runId = newRunId();
  await pool.query(
    `insert into agent_runs (id, tenant_id, agent_id, task_id, status, created_at, updated_at)
     values ($1, $2, $3, $4, 'running', now(), now())`,
    [runId, event.tenantId, agent.id, event.taskId],
  );

  const dispatchText =
    action.mode === "analyze_only"
      ? `（自动化·仅分析）任务：${task.title}\n\n${task.description ?? ""}`
      : `执行任务：${task.title}\n\n${task.description ?? ""}`;

  const envelope = {
    protocol_version: 1,
    type: "inbound_user",
    trace_id: runId,
    tenant_id: event.tenantId,
    bot_id: agent.bot_id,
    task_id: task.id,
    run_id: runId,
    ts: new Date().toISOString(),
    payload: {
      conversation_id: task.linked_conversation_id,
      message_id: runId,
      text: dispatchText,
      context: {
        task: {
          id: task.id,
          title: task.title,
          description: task.description,
          acceptance: task.acceptance,
          repoUrl: task.repo_url,
          baseBranch: task.base_branch,
          workspaceMode: task.workspace_mode,
          branchName: `no/${task.id}`,
        },
        automationRunId,
      },
    },
  };

  nc.publish(
    "no.automation.action",
    sc.encode(
      JSON.stringify({
        type: "assign_agent",
        capability,
        taskId: event.taskId,
        tenantId: event.tenantId,
        agentId: agent.id,
        botId: agent.bot_id,
        runId,
        automationRunId,
        reason: `automation:${automationRunId}`,
      }),
    ),
  );

  nc.publish(
    "no.message.route",
    sc.encode(
      JSON.stringify({
        botId: agent.bot_id,
        envelope,
      }),
    ),
  );

  await pool.query(`update automation_runs set status = $2, detail = detail || $3::jsonb, updated_at = now() where id = $1`, [
    automationRunId,
    "completed",
    JSON.stringify({ action: "assign_agent", agentId: agent.id, runId }),
  ]);
}

async function main() {
  const env = loadEnv(process.env);
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
  const nc = await connect({ servers: env.NATS_URL });
  const stormGuard = new Map<string, { count: number; resetAt: number }>();

  const sub = nc.subscribe("no.task.status_changed");
  console.log("worker-automation listening on no.task.status_changed");
  for await (const msg of sub) {
    const event = JSON.parse(sc.decode(msg.data)) as StatusEvent;

    if (event.automationRunId) {
      continue;
    }

    const key = `${event.spaceId}:${event.to}`;
    const now = Date.now();
    const slot = stormGuard.get(key) ?? { count: 0, resetAt: now + 3600_000 };
    if (now > slot.resetAt) {
      slot.count = 0;
      slot.resetAt = now + 3600_000;
    }
    slot.count += 1;
    stormGuard.set(key, slot);
    if (slot.count > 30) {
      console.warn("automation storm suppressed", key);
      nc.publish(
        "no.notify.push",
        sc.encode(
          JSON.stringify({
            title: "自动化熔断",
            body: `space ${event.spaceId} 触发过于频繁`,
            kind: "system",
          }),
        ),
      );
      continue;
    }

    const autos = await pool.query<AutomationRow>(
      `select id, tenant_id, space_id, name, enabled, trigger, actions, max_fires_per_hour
       from automations where space_id = $1 and tenant_id = $2 and enabled = true`,
      [event.spaceId, event.tenantId],
    );

    for (const auto of autos.rows) {
      if (!matchesTrigger(auto.trigger, event.to)) continue;

      const recent = await firesInLastHour(pool, auto.id);
      if (recent >= auto.max_fires_per_hour) {
        console.warn("max_fires_per_hour", auto.id, recent);
        continue;
      }

      const runInsert = await pool.query<{ id: string }>(
        `insert into automation_runs (tenant_id, automation_id, status, detail, created_at, updated_at)
         values ($1, $2, 'running', $3::jsonb, now(), now()) returning id`,
        [
          event.tenantId,
          auto.id,
          JSON.stringify({ taskId: event.taskId, to: event.to, from: event.from, name: auto.name }),
        ],
      );
      const automationRunId = runInsert.rows[0]!.id;

      nc.publish(
        "no.automation.evaluate",
        sc.encode(
          JSON.stringify({
            ...event,
            automationId: auto.id,
            automationRunId,
            matched: true,
          }),
        ),
      );

      for (const action of auto.actions ?? []) {
        const type = String(action.type ?? "");
        if (type === "assign_agent") {
          await executeAssignAgent(pool, nc, event, action, automationRunId);
        } else {
          nc.publish(
            "no.automation.action",
            sc.encode(JSON.stringify({ ...action, taskId: event.taskId, tenantId: event.tenantId, automationRunId })),
          );
        }
      }
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});