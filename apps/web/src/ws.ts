import { ref } from "vue";
import { getToken } from "./api";

export type ConversationEvent = {
  type: string;
  conversationId?: string;
  runId?: string;
  textDelta?: string;
  streamingBody?: string;
  message?: Record<string, unknown>;
};

type Listener = (ev: ConversationEvent) => void;

let socket: WebSocket | null = null;
const connected = ref(false);
let userId = "";
let pendingConversationId: string | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<Listener>();

function wsUrl() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws`;
}

function clearTimers() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function sendSubscribe(conversationId: string) {
  if (!socket || socket.readyState !== WebSocket.OPEN || !connected.value) return;
  socket.send(
    JSON.stringify({
      type: "subscribe",
      trace_id: "subscribe",
      tenant_id: "default",
      payload: { channel: `conversation:${conversationId}` },
    }),
  );
}

function connect() {
  const token = getToken();
  if (!token || !userId) return;

  socket = new WebSocket(wsUrl());

  socket.onopen = () => {
    socket!.send(
      JSON.stringify({
        type: "auth",
        trace_id: "auth",
        tenant_id: "default",
        payload: { token, user_id: userId },
      }),
    );
  };

  socket.onmessage = (ev) => {
    let data: ConversationEvent;
    try {
      data = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (data.type === "auth_ok") {
      connected.value = true;
      if (pendingConversationId) sendSubscribe(pendingConversationId);
      pingTimer = setInterval(() => {
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "ping", trace_id: "ping", tenant_id: "default", payload: {} }));
        }
      }, 25_000);
      return;
    }
    if (data.type === "auth_fail") {
      connected.value = false;
      socket?.close();
      return;
    }
    if (data.type === "stream.partial" || data.type === "message.created") {
      for (const fn of listeners) fn(data);
    }
  };

  socket.onclose = () => {
    connected.value = false;
    socket = null;
    clearTimers();
    if (userId) reconnectTimer = setTimeout(connect, 3000);
  };

  socket.onerror = () => socket?.close();
}

export function isWsConnected() {
  return connected.value && socket?.readyState === WebSocket.OPEN;
}

export function onConversationEvent(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function connectUserWs(uid: string) {
  userId = uid;
  if (socket) return;
  connect();
}

export function subscribeConversation(conversationId: string) {
  pendingConversationId = conversationId;
  if (connected.value) sendSubscribe(conversationId);
}

export function disconnectUserWs() {
  clearTimers();
  userId = "";
  if (socket) {
    socket.onclose = null;
    socket.close();
  }
  socket = null;
  connected.value = false;
  pendingConversationId = null;
}