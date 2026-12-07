export const ROLES = ["owner", "admin", "member", "approver", "guest"] as const;
export type Role = (typeof ROLES)[number];

export const AGENT_TYPES = [
  "hermes",
  "cursor",
  "codex",
  "dsh",
  "workbuddy",
  "doubao",
  "super",
] as const;
export type AgentType = (typeof AGENT_TYPES)[number];

export const AGENT_CAPABILITIES = [
  "code",
  "test",
  "docs",
  "ops",
  "browser",
  "api_test",
] as const;
export type AgentCapability = (typeof AGENT_CAPABILITIES)[number];

export const TASK_STATUSES = [
  "backlog",
  "ready",
  "in_progress",
  "in_review",
  "to_test",
  "testing",
  "done",
  "blocked",
  "cancelled",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const RISK_LEVELS = ["L1", "L2", "L3"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const REPLY_MODES = ["mention_only", "auto"] as const;
export type ReplyMode = (typeof REPLY_MODES)[number];

export const ARTIFACT_TYPES = [
  "diff",
  "preview_url",
  "screenshot",
  "recording",
  "report",
  "coverage",
  "decision",
] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export const ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  VALIDATION: "VALIDATION",
  CONFLICT: "CONFLICT",
  AGENT_OFFLINE: "AGENT_OFFLINE",
  APPROVAL_EXPIRED: "APPROVAL_EXPIRED",
  QUOTA_EXCEEDED: "QUOTA_EXCEEDED",
  PROTOCOL_UNSUPPORTED: "PROTOCOL_UNSUPPORTED",
  RATE_LIMITED: "RATE_LIMITED",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export function guestPermissions() {
  return {
    canDispatchAgent: false,
    canApproveL2L3: false,
    canEditAutomation: false,
    canReadTasks: true,
    canJoinInvitedConversation: true,
  } as const;
}
