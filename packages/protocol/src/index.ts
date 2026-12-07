/** NativeOffice channel & gateway protocol (v1) */

export const PROTOCOL_VERSION = 1;
export const PROTOCOL_MIN_VERSION = 1;

export type EnvelopeType =
  | "ping"
  | "pong"
  | "auth"
  | "auth_ok"
  | "auth_fail"
  | "inbound_user"
  | "stream_partial"
  | "stream_final"
  | "tool_event"
  | "approval_request"
  | "approval_result"
  | "cancel"
  | "error"
  | "presence"
  | "file_ref"
  | "subscribe"
  | "event";

export interface Envelope<T = unknown> {
  protocol_version: number;
  type: EnvelopeType;
  trace_id: string;
  tenant_id: string;
  bot_id?: string;
  session_id?: string;
  task_id?: string;
  run_id?: string;
  payload: T;
  ts: string;
}

export interface InboundUserPayload {
  conversation_id: string;
  message_id: string;
  text: string;
  mention_agent_ids?: string[];
  file_ids?: string[];
  reply_to_message_id?: string;
  hop_count?: number;
  context?: Record<string, unknown>;
}

export interface StreamPartialPayload {
  conversation_id: string;
  run_id: string;
  text_delta: string;
  thinking?: boolean;
}

export interface StreamFinalPayload {
  conversation_id: string;
  run_id: string;
  text: string;
  file_ids?: string[];
}

export interface ApprovalRequestPayload {
  approval_id: string;
  action_type: string;
  action_summary: string;
  impact: string;
  suggested_level: "L1" | "L2" | "L3";
  command?: string;
  paths?: string[];
}

export interface ApprovalResultPayload {
  approval_id: string;
  decision: "approved" | "rejected" | "expired";
  decided_by?: string;
}

export interface CancelPayload {
  run_id: string;
  reason?: string;
}

export function makeEnvelope<T>(
  type: EnvelopeType,
  partial: Omit<Envelope<T>, "protocol_version" | "type" | "ts"> & { ts?: string },
): Envelope<T> {
  return {
    protocol_version: PROTOCOL_VERSION,
    type,
    ts: partial.ts ?? new Date().toISOString(),
    trace_id: partial.trace_id,
    tenant_id: partial.tenant_id,
    bot_id: partial.bot_id,
    session_id: partial.session_id,
    task_id: partial.task_id,
    run_id: partial.run_id,
    payload: partial.payload,
  };
}

export function assertProtocolCompatible(version: number): boolean {
  return version >= PROTOCOL_MIN_VERSION && version <= PROTOCOL_VERSION;
}
