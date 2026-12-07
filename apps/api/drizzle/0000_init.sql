CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS tenants (
  id text PRIMARY KEY,
  name text NOT NULL,
  multi_tenant_enabled boolean DEFAULT false NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL REFERENCES tenants(id),
  email text NOT NULL,
  password_hash text NOT NULL,
  display_name text NOT NULL,
  is_bootstrap_owner boolean DEFAULT false NOT NULL,
  last_seen_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS users_tenant_email ON users(tenant_id, email);

CREATE TABLE IF NOT EXISTS organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  timezone text DEFAULT 'Asia/Shanghai' NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS org_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  org_id uuid NOT NULL REFERENCES organizations(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS org_member_unique ON org_memberships(org_id, user_id);

CREATE TABLE IF NOT EXISTS invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  org_id uuid NOT NULL REFERENCES organizations(id),
  email text NOT NULL,
  role text DEFAULT 'member' NOT NULL,
  token text NOT NULL,
  max_uses integer DEFAULT 1 NOT NULL,
  used_count integer DEFAULT 0 NOT NULL,
  expires_at timestamptz NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  org_id uuid REFERENCES organizations(id),
  space_id uuid,
  owner_user_id uuid REFERENCES users(id),
  name text NOT NULL,
  type text NOT NULL,
  kind text DEFAULT 'worker' NOT NULL,
  capabilities jsonb DEFAULT '[]'::jsonb NOT NULL,
  bot_id text NOT NULL,
  bot_key_hash text NOT NULL,
  bot_key_hash_prev text,
  bot_key_prev_expires_at timestamptz,
  online boolean DEFAULT false NOT NULL,
  plugin_version text,
  last_seen_at timestamptz,
  total_tokens integer DEFAULT 0 NOT NULL,
  max_concurrent_runs integer DEFAULT 3 NOT NULL,
  disabled boolean DEFAULT false NOT NULL,
  deleted_at timestamptz,
  machine_meta jsonb DEFAULT '{}'::jsonb,
  approver_user_ids jsonb DEFAULT '[]'::jsonb,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS agents_bot_id ON agents(bot_id);
CREATE INDEX IF NOT EXISTS agents_tenant ON agents(tenant_id);

CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  org_id uuid NOT NULL REFERENCES organizations(id),
  type text NOT NULL,
  title text,
  hop_limit integer DEFAULT 5 NOT NULL,
  created_by uuid REFERENCES users(id),
  muted boolean DEFAULT false NOT NULL,
  pinned boolean DEFAULT false NOT NULL,
  deleted_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS conversation_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  user_id uuid REFERENCES users(id),
  agent_id uuid REFERENCES agents(id),
  role text DEFAULT 'member' NOT NULL,
  last_read_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS conv_members_conv ON conversation_members(conversation_id);

CREATE TABLE IF NOT EXISTS agent_reply_modes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  agent_id uuid NOT NULL REFERENCES agents(id),
  mode text DEFAULT 'mention_only' NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS reply_mode_unique ON agent_reply_modes(conversation_id, agent_id);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  client_msg_id text,
  sender_user_id uuid REFERENCES users(id),
  sender_agent_id uuid REFERENCES agents(id),
  type text DEFAULT 'text' NOT NULL,
  text text,
  streaming_body text,
  reply_to_message_id uuid,
  mention_agent_ids jsonb DEFAULT '[]'::jsonb,
  file_ids jsonb DEFAULT '[]'::jsonb,
  run_id text,
  hop_count integer DEFAULT 0 NOT NULL,
  revoked_at timestamptz,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conv_created ON messages(conversation_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS messages_client_msg ON messages(conversation_id, client_msg_id);

CREATE TABLE IF NOT EXISTS files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  object_key text NOT NULL,
  filename text NOT NULL,
  mime text NOT NULL,
  size integer NOT NULL,
  uploaded_by_user_id uuid REFERENCES users(id),
  uploaded_by_agent_id uuid REFERENCES agents(id),
  scanned boolean DEFAULT false NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  bot_id text NOT NULL,
  conversation_id uuid NOT NULL,
  message_id uuid NOT NULL,
  run_id text NOT NULL,
  payload jsonb NOT NULL,
  status text DEFAULT 'pending' NOT NULL,
  attempts integer DEFAULT 0 NOT NULL,
  next_retry_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS outbox_bot_status ON agent_outbox(bot_id, status);

CREATE TABLE IF NOT EXISTS approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  agent_id uuid NOT NULL REFERENCES agents(id),
  conversation_id uuid,
  task_id uuid,
  run_id text,
  action_type text NOT NULL,
  action_summary text NOT NULL,
  impact text NOT NULL,
  risk_level text NOT NULL,
  command text,
  paths jsonb DEFAULT '[]'::jsonb,
  status text DEFAULT 'pending' NOT NULL,
  require_mode text DEFAULT 'require_any' NOT NULL,
  routed_user_ids jsonb DEFAULT '[]'::jsonb,
  expires_at timestamptz NOT NULL,
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS approval_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  approval_id uuid NOT NULL REFERENCES approvals(id),
  user_id uuid NOT NULL REFERENCES users(id),
  decision text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS approval_decision_unique ON approval_decisions(approval_id, user_id);

CREATE TABLE IF NOT EXISTS auth_whitelist_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  scope text NOT NULL,
  agent_id uuid REFERENCES agents(id),
  pattern text NOT NULL,
  risk_max text DEFAULT 'L2' NOT NULL,
  window_until timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS risk_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  name text NOT NULL,
  tool_name text,
  command_regex text,
  path_prefix text,
  level text NOT NULL,
  enabled boolean DEFAULT true NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  trace_id text,
  actor_user_id uuid,
  actor_agent_id uuid,
  action text NOT NULL,
  resource_type text,
  resource_id text,
  detail jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_tenant_created ON audit_events(tenant_id, created_at);

CREATE TABLE IF NOT EXISTS spaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  org_id uuid NOT NULL REFERENCES organizations(id),
  name text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  space_id uuid NOT NULL REFERENCES spaces(id),
  name text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS space_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  space_id uuid NOT NULL REFERENCES spaces(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role text DEFAULT 'member' NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS space_member_unique ON space_memberships(space_id, user_id);

CREATE TABLE IF NOT EXISTS tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  space_id uuid NOT NULL REFERENCES spaces(id),
  project_id uuid REFERENCES projects(id),
  parent_task_id uuid,
  title text NOT NULL,
  description text,
  acceptance text,
  priority text DEFAULT 'medium' NOT NULL,
  status text DEFAULT 'backlog' NOT NULL,
  assignee_user_id uuid REFERENCES users(id),
  assignee_agent_id uuid REFERENCES agents(id),
  watcher_user_ids jsonb DEFAULT '[]'::jsonb,
  tags jsonb DEFAULT '[]'::jsonb,
  linked_conversation_id uuid,
  repo_url text,
  base_branch text,
  workspace_mode text DEFAULT 'branch' NOT NULL,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_space_status ON tasks(space_id, status);

CREATE TABLE IF NOT EXISTS task_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  task_id uuid NOT NULL REFERENCES tasks(id),
  author_user_id uuid REFERENCES users(id),
  author_agent_id uuid REFERENCES agents(id),
  body text NOT NULL,
  non_blocking boolean DEFAULT false NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS task_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  task_id uuid NOT NULL REFERENCES tasks(id),
  type text NOT NULL,
  url text NOT NULL,
  label text,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS task_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  task_id uuid NOT NULL REFERENCES tasks(id),
  type text NOT NULL,
  url text,
  file_id uuid,
  meta jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS task_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  task_id uuid NOT NULL REFERENCES tasks(id),
  from_status text,
  to_status text NOT NULL,
  automation_run_id uuid,
  actor_user_id uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  space_id uuid NOT NULL REFERENCES spaces(id),
  name text NOT NULL,
  version text DEFAULT '1.0.0' NOT NULL,
  body_markdown text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_instructions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  space_id uuid REFERENCES spaces(id),
  agent_id uuid REFERENCES agents(id),
  name text NOT NULL,
  body_markdown text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS automations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  space_id uuid NOT NULL REFERENCES spaces(id),
  name text NOT NULL,
  enabled boolean DEFAULT true NOT NULL,
  trigger jsonb NOT NULL,
  actions jsonb NOT NULL,
  max_fires_per_hour integer DEFAULT 30 NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS automation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  automation_id uuid NOT NULL REFERENCES automations(id),
  status text DEFAULT 'running' NOT NULL,
  detail jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id uuid NOT NULL REFERENCES agents(id),
  conversation_id uuid,
  task_id uuid,
  status text DEFAULT 'running' NOT NULL,
  skill_pins jsonb DEFAULT '{}'::jsonb,
  streaming_body text,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS connectors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  space_id uuid REFERENCES spaces(id),
  type text NOT NULL,
  name text NOT NULL,
  config_enc text NOT NULL,
  capabilities jsonb DEFAULT '[]'::jsonb,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS connector_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  connector_id uuid NOT NULL REFERENCES connectors(id),
  label text NOT NULL,
  secret_ref text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  key_hash text NOT NULL,
  scopes jsonb DEFAULT '["read"]'::jsonb NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_endpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  platform text NOT NULL,
  token text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  user_id uuid NOT NULL,
  channel text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  status text DEFAULT 'queued' NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS feature_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  key text NOT NULL,
  value jsonb NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tenant_quotas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  seats integer DEFAULT 100 NOT NULL,
  max_agents integer DEFAULT 50 NOT NULL,
  monthly_tokens integer DEFAULT 0 NOT NULL,
  storage_gb integer DEFAULT 100 NOT NULL,
  hard_limit boolean DEFAULT false NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_counters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  period text NOT NULL,
  tokens integer DEFAULT 0 NOT NULL,
  storage_bytes integer DEFAULT 0 NOT NULL,
  scheduler_tokens integer DEFAULT 0 NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS release_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  platform text NOT NULL,
  version text NOT NULL,
  url text NOT NULL,
  sha256 text,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  name text NOT NULL,
  description text NOT NULL,
  definition jsonb NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  to_email text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  status text DEFAULT 'queued' NOT NULL,
  attempts integer DEFAULT 0 NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_nonces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  nonce text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS webhook_nonce_unique ON webhook_nonces(tenant_id, nonce);
