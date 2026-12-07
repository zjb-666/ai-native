import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  index,
  uuid,
} from "drizzle-orm/pg-core";

const ts = {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
};

export const tenants = pgTable("tenants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  multiTenantEnabled: boolean("multi_tenant_enabled").default(false).notNull(),
  ...ts,
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull(),
    isBootstrapOwner: boolean("is_bootstrap_owner").default(false).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...ts,
  },
  (t) => [uniqueIndex("users_tenant_email").on(t.tenantId, t.email)],
);

export const organizations = pgTable("organizations", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id")
    .notNull()
    .references(() => tenants.id),
  name: text("name").notNull(),
  timezone: text("timezone").default("Asia/Shanghai").notNull(),
  ...ts,
});

export const orgMemberships = pgTable(
  "org_memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: text("tenant_id").notNull(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    role: text("role").notNull(),
    ...ts,
  },
  (t) => [uniqueIndex("org_member_unique").on(t.orgId, t.userId)],
);

export const invitations = pgTable("invitations", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id),
  email: text("email").notNull(),
  role: text("role").default("member").notNull(),
  token: text("token").notNull(),
  maxUses: integer("max_uses").default(1).notNull(),
  usedCount: integer("used_count").default(0).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  ...ts,
});

export const agents = pgTable("agents", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  orgId: uuid("org_id").references(() => organizations.id),
  spaceId: uuid("space_id"),
  ownerUserId: uuid("owner_user_id").references(() => users.id),
  name: text("name").notNull(),
  type: text("type").notNull(),
  kind: text("kind").default("worker").notNull(),
  capabilities: jsonb("capabilities").$type<string[]>().default([]).notNull(),
  botId: text("bot_id").notNull(),
  botKeyHash: text("bot_key_hash").notNull(),
  botKeyHashPrev: text("bot_key_hash_prev"),
  botKeyPrevExpiresAt: timestamp("bot_key_prev_expires_at", { withTimezone: true }),
  online: boolean("online").default(false).notNull(),
  pluginVersion: text("plugin_version"),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  totalTokens: integer("total_tokens").default(0).notNull(),
  maxConcurrentRuns: integer("max_concurrent_runs").default(3).notNull(),
  disabled: boolean("disabled").default(false).notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  machineMeta: jsonb("machine_meta").$type<Record<string, unknown>>().default({}),
  approverUserIds: jsonb("approver_user_ids").$type<string[]>().default([]),
  ...ts,
}, (t) => [uniqueIndex("agents_bot_id").on(t.botId), index("agents_tenant").on(t.tenantId)]);

export const conversations = pgTable("conversations", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id),
  type: text("type").notNull(), // dm | group | agent_dm
  title: text("title"),
  hopLimit: integer("hop_limit").default(5).notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  muted: boolean("muted").default(false).notNull(),
  pinned: boolean("pinned").default(false).notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  ...ts,
});

export const conversationMembers = pgTable(
  "conversation_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: text("tenant_id").notNull(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id),
    userId: uuid("user_id").references(() => users.id),
    agentId: uuid("agent_id").references(() => agents.id),
    role: text("role").default("member").notNull(),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }),
    ...ts,
  },
  (t) => [index("conv_members_conv").on(t.conversationId)],
);

export const agentReplyModes = pgTable(
  "agent_reply_modes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: text("tenant_id").notNull(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id),
    mode: text("mode").default("mention_only").notNull(),
    ...ts,
  },
  (t) => [uniqueIndex("reply_mode_unique").on(t.conversationId, t.agentId)],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: text("tenant_id").notNull(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id),
    clientMsgId: text("client_msg_id"),
    senderUserId: uuid("sender_user_id").references(() => users.id),
    senderAgentId: uuid("sender_agent_id").references(() => agents.id),
    type: text("type").default("text").notNull(),
    text: text("text"),
    streamingBody: text("streaming_body"),
    replyToMessageId: uuid("reply_to_message_id"),
    mentionAgentIds: jsonb("mention_agent_ids").$type<string[]>().default([]),
    fileIds: jsonb("file_ids").$type<string[]>().default([]),
    runId: text("run_id"),
    hopCount: integer("hop_count").default(0).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    ...ts,
  },
  (t) => [
    index("messages_conv_created").on(t.conversationId, t.createdAt),
    uniqueIndex("messages_client_msg").on(t.conversationId, t.clientMsgId),
  ],
);

export const files = pgTable("files", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  objectKey: text("object_key").notNull(),
  filename: text("filename").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  uploadedByUserId: uuid("uploaded_by_user_id").references(() => users.id),
  uploadedByAgentId: uuid("uploaded_by_agent_id").references(() => agents.id),
  scanned: boolean("scanned").default(false).notNull(),
  ...ts,
});

export const agentOutbox = pgTable(
  "agent_outbox",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: text("tenant_id").notNull(),
    botId: text("bot_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    messageId: uuid("message_id").notNull(),
    runId: text("run_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status").default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...ts,
  },
  (t) => [index("outbox_bot_status").on(t.botId, t.status)],
);

export const approvals = pgTable("approvals", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  agentId: uuid("agent_id")
    .notNull()
    .references(() => agents.id),
  conversationId: uuid("conversation_id"),
  taskId: uuid("task_id"),
  runId: text("run_id"),
  actionType: text("action_type").notNull(),
  actionSummary: text("action_summary").notNull(),
  impact: text("impact").notNull(),
  riskLevel: text("risk_level").notNull(),
  command: text("command"),
  paths: jsonb("paths").$type<string[]>().default([]),
  status: text("status").default("pending").notNull(),
  requireMode: text("require_mode").default("require_any").notNull(),
  routedUserIds: jsonb("routed_user_ids").$type<string[]>().default([]),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  ...ts,
});

export const approvalDecisions = pgTable(
  "approval_decisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: text("tenant_id").notNull(),
    approvalId: uuid("approval_id")
      .notNull()
      .references(() => approvals.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    decision: text("decision").notNull(),
    ...ts,
  },
  (t) => [uniqueIndex("approval_decision_unique").on(t.approvalId, t.userId)],
);

export const authWhitelistRules = pgTable("auth_whitelist_rules", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  scope: text("scope").notNull(), // once | window | permanent
  agentId: uuid("agent_id").references(() => agents.id),
  pattern: text("pattern").notNull(),
  riskMax: text("risk_max").default("L2").notNull(),
  windowUntil: timestamp("window_until", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  ...ts,
});

export const riskRules = pgTable("risk_rules", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  name: text("name").notNull(),
  toolName: text("tool_name"),
  commandRegex: text("command_regex"),
  pathPrefix: text("path_prefix"),
  level: text("level").notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  ...ts,
});

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: text("tenant_id").notNull(),
    traceId: text("trace_id"),
    actorUserId: uuid("actor_user_id"),
    actorAgentId: uuid("actor_agent_id"),
    action: text("action").notNull(),
    resourceType: text("resource_type"),
    resourceId: text("resource_id"),
    detail: jsonb("detail").$type<Record<string, unknown>>().default({}),
    ...ts,
  },
  (t) => [index("audit_tenant_created").on(t.tenantId, t.createdAt)],
);

export const spaces = pgTable("spaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id),
  name: text("name").notNull(),
  ...ts,
});

export const projects = pgTable("projects", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  spaceId: uuid("space_id")
    .notNull()
    .references(() => spaces.id),
  name: text("name").notNull(),
  ...ts,
});

export const spaceMemberships = pgTable(
  "space_memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: text("tenant_id").notNull(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    role: text("role").default("member").notNull(),
    ...ts,
  },
  (t) => [uniqueIndex("space_member_unique").on(t.spaceId, t.userId)],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: text("tenant_id").notNull(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id),
    projectId: uuid("project_id").references(() => projects.id),
    parentTaskId: uuid("parent_task_id"),
    title: text("title").notNull(),
    description: text("description"),
    acceptance: text("acceptance"),
    priority: text("priority").default("medium").notNull(),
    status: text("status").default("backlog").notNull(),
    assigneeUserId: uuid("assignee_user_id").references(() => users.id),
    assigneeAgentId: uuid("assignee_agent_id").references(() => agents.id),
    watcherUserIds: jsonb("watcher_user_ids").$type<string[]>().default([]),
    tags: jsonb("tags").$type<string[]>().default([]),
    linkedConversationId: uuid("linked_conversation_id"),
    repoUrl: text("repo_url"),
    baseBranch: text("base_branch"),
    workspaceMode: text("workspace_mode").default("branch").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    ...ts,
  },
  (t) => [index("tasks_space_status").on(t.spaceId, t.status)],
);

export const taskComments = pgTable("task_comments", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  taskId: uuid("task_id")
    .notNull()
    .references(() => tasks.id),
  authorUserId: uuid("author_user_id").references(() => users.id),
  authorAgentId: uuid("author_agent_id").references(() => agents.id),
  body: text("body").notNull(),
  nonBlocking: boolean("non_blocking").default(false).notNull(),
  ...ts,
});

export const taskLinks = pgTable("task_links", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  taskId: uuid("task_id")
    .notNull()
    .references(() => tasks.id),
  type: text("type").notNull(),
  url: text("url").notNull(),
  label: text("label"),
  ...ts,
});

export const taskArtifacts = pgTable("task_artifacts", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  taskId: uuid("task_id")
    .notNull()
    .references(() => tasks.id),
  type: text("type").notNull(),
  url: text("url"),
  fileId: uuid("file_id"),
  meta: jsonb("meta").$type<Record<string, unknown>>().default({}),
  ...ts,
});

export const taskStatusEvents = pgTable("task_status_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  taskId: uuid("task_id")
    .notNull()
    .references(() => tasks.id),
  fromStatus: text("from_status"),
  toStatus: text("to_status").notNull(),
  automationRunId: uuid("automation_run_id"),
  actorUserId: uuid("actor_user_id"),
  ...ts,
});

export const skills = pgTable("skills", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  spaceId: uuid("space_id")
    .notNull()
    .references(() => spaces.id),
  name: text("name").notNull(),
  version: text("version").default("1.0.0").notNull(),
  bodyMarkdown: text("body_markdown").notNull(),
  ...ts,
});

export const agentInstructions = pgTable("agent_instructions", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  spaceId: uuid("space_id").references(() => spaces.id),
  agentId: uuid("agent_id").references(() => agents.id),
  name: text("name").notNull(),
  bodyMarkdown: text("body_markdown").notNull(),
  ...ts,
});

export const automations = pgTable("automations", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  spaceId: uuid("space_id")
    .notNull()
    .references(() => spaces.id),
  name: text("name").notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  trigger: jsonb("trigger").$type<Record<string, unknown>>().notNull(),
  actions: jsonb("actions").$type<Record<string, unknown>[]>().notNull(),
  maxFiresPerHour: integer("max_fires_per_hour").default(30).notNull(),
  ...ts,
});

export const automationRuns = pgTable("automation_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  automationId: uuid("automation_id")
    .notNull()
    .references(() => automations.id),
  status: text("status").default("running").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().default({}),
  ...ts,
});

export const agentRuns = pgTable("agent_runs", {
  id: text("id").primaryKey(),
  tenantId: text("tenant_id").notNull(),
  agentId: uuid("agent_id")
    .notNull()
    .references(() => agents.id),
  conversationId: uuid("conversation_id"),
  taskId: uuid("task_id"),
  status: text("status").default("running").notNull(),
  skillPins: jsonb("skill_pins").$type<Record<string, string>>().default({}),
  streamingBody: text("streaming_body"),
  ...ts,
});

export const connectors = pgTable("connectors", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  spaceId: uuid("space_id").references(() => spaces.id),
  type: text("type").notNull(), // feishu | apifox | git | webhook
  name: text("name").notNull(),
  configEnc: text("config_enc").notNull(),
  capabilities: jsonb("capabilities").$type<string[]>().default([]),
  ...ts,
});

export const connectorAccounts = pgTable("connector_accounts", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  connectorId: uuid("connector_id")
    .notNull()
    .references(() => connectors.id),
  label: text("label").notNull(),
  secretRef: text("secret_ref").notNull(),
  ...ts,
});

export const apiKeys = pgTable("api_keys", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull(),
  scopes: jsonb("scopes").$type<string[]>().default(["read"]).notNull(),
  ...ts,
});

export const notificationEndpoints = pgTable("notification_endpoints", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  platform: text("platform").notNull(),
  token: text("token").notNull(),
  ...ts,
});

export const notificationLog = pgTable("notification_log", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  userId: uuid("user_id").notNull(),
  channel: text("channel").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  status: text("status").default("queued").notNull(),
  ...ts,
});

export const featureFlags = pgTable("feature_flags", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  key: text("key").notNull(),
  value: jsonb("value").$type<unknown>().notNull(),
  ...ts,
});

export const tenantQuotas = pgTable("tenant_quotas", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  seats: integer("seats").default(100).notNull(),
  maxAgents: integer("max_agents").default(50).notNull(),
  monthlyTokens: integer("monthly_tokens").default(0).notNull(),
  storageGb: integer("storage_gb").default(100).notNull(),
  hardLimit: boolean("hard_limit").default(false).notNull(),
  ...ts,
});

export const usageCounters = pgTable("usage_counters", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  period: text("period").notNull(),
  tokens: integer("tokens").default(0).notNull(),
  storageBytes: integer("storage_bytes").default(0).notNull(),
  schedulerTokens: integer("scheduler_tokens").default(0).notNull(),
  ...ts,
});

export const releaseArtifacts = pgTable("release_artifacts", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  platform: text("platform").notNull(),
  version: text("version").notNull(),
  url: text("url").notNull(),
  sha256: text("sha256"),
  ...ts,
});

export const workflowTemplates = pgTable("workflow_templates", {
  id: uuid("id").defaultRandom().primaryKey(),
  key: text("key").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  definition: jsonb("definition").$type<Record<string, unknown>>().notNull(),
  ...ts,
});

export const emailOutbox = pgTable("email_outbox", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: text("tenant_id").notNull(),
  toEmail: text("to_email").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: text("status").default("queued").notNull(),
  attempts: integer("attempts").default(0).notNull(),
  ...ts,
});

export const webhookNonces = pgTable(
  "webhook_nonces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: text("tenant_id").notNull(),
    nonce: text("nonce").notNull(),
    ...ts,
  },
  (t) => [uniqueIndex("webhook_nonce_unique").on(t.tenantId, t.nonce)],
);
