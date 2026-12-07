<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { api } from "../api";
import { extractMentionAgentIds } from "../mentions";
import { useAuthStore } from "../stores/auth";
import { connectUserWs, disconnectUserWs, isWsConnected, onConversationEvent, subscribeConversation } from "../ws";

type Conversation = { id: string; title?: string; type: string };
type Message = { id: string; text?: string; senderUserId?: string; senderAgentId?: string; revokedAt?: string; runId?: string; _streaming?: boolean };
type Agent = { id: string; name: string };
type SearchHit = { id: string; conversation_id: string; text: string };

const route = useRoute();
const auth = useAuthStore();
const conversations = ref<Conversation[]>([]);
const currentId = ref("");
const current = computed(() => conversations.value.find((c) => c.id === currentId.value));
const messages = ref<Message[]>([]);
const agents = ref<Agent[]>([]);
const text = ref("");
const search = ref("");
const hits = ref<SearchHit[] | null>(null);
const highlighted = ref("");
const log = ref<HTMLElement | null>(null);
const initializing = ref(true);
const loading = ref(false);
const sending = ref(false);
const searching = ref(false);
const error = ref("");
let selection = 0;
let pollTimer: ReturnType<typeof setInterval> | undefined;
let offWs: (() => void) | undefined;
let disposed = false;

function upsert(msg: Message) {
  const idx = messages.value.findIndex((m) => m.id === msg.id || (m._streaming && msg.runId && m.runId === msg.runId));
  if (idx >= 0) messages.value[idx] = { ...messages.value[idx], ...msg };
  else messages.value.unshift(msg);
}

async function refresh(id: string, generation = selection) {
  const snapshot = new Set(messages.value);
  const rows = await api<Message[]>(`/api/v1/conversations/${id}/messages`);
  if (disposed || generation !== selection) return;
  const ids = new Set(rows.map((m) => m.id));
  const completed = new Set(rows.map((m) => m.runId).filter(Boolean));
  const newer = messages.value.filter((m) => !ids.has(m.id) && (
    m._streaming ? !completed.has(m.runId) : !snapshot.has(m)
  ));
  messages.value = [...newer, ...rows];
}

async function scrollToMessage(id?: string) {
  await nextTick();
  if (id) document.getElementById(`message-${id}`)?.scrollIntoView({ block: "nearest" });
  else if (log.value) log.value.scrollTop = log.value.scrollHeight;
}

async function openConv(id: string, messageId = "") {
  const generation = ++selection;
  currentId.value = id;
  messages.value = [];
  highlighted.value = "";
  error.value = "";
  loading.value = true;
  subscribeConversation(id);
  try {
    await refresh(id, generation);
    if (generation !== selection) return;
    if (messageId && !messages.value.some((m) => m.id === messageId)) {
      error.value = "这条消息不在当前加载的记录里。";
    } else {
      highlighted.value = messageId;
    }
    await scrollToMessage(highlighted.value);
  } catch {
    if (generation === selection) error.value = "会话加载失败，请重新选择会话。";
  } finally {
    if (generation === selection) loading.value = false;
  }
}

function catchUp() {
  if (currentId.value && !loading.value) void refresh(currentId.value).catch(() => {});
}

watch(isWsConnected, (connected) => { if (connected) catchUp(); });
watch(() => messages.value[0]?.id, () => {
  const el = log.value;
  if (!highlighted.value && (!el || el.scrollHeight - el.scrollTop - el.clientHeight < 96)) void scrollToMessage();
});
watch(() => route.query.open, (id) => {
  if (!initializing.value && typeof id === "string" && conversations.value.some((c) => c.id === id)) void openConv(id);
});

onMounted(async () => {
  try {
    await auth.refreshMe();
    if (disposed) return;
    offWs = onConversationEvent((ev) => {
      if (!currentId.value || ev.conversationId !== currentId.value) return;
      if (ev.type === "message.created" && ev.message) {
        upsert({ ...(ev.message as Message), _streaming: false });
      } else if (ev.type === "stream.partial" && ev.runId && !messages.value.some((m) => m.runId === ev.runId && m.senderAgentId && !m._streaming)) {
        upsert({ id: `stream:${ev.runId}`, runId: ev.runId, senderAgentId: "streaming", text: ev.streamingBody ?? "", _streaming: true });
      }
    });
    if (auth.user?.id) connectUserWs(auth.user.id);
    [conversations.value, agents.value] = await Promise.all([api<Conversation[]>("/api/v1/conversations"), api<Agent[]>("/api/v1/agents")]);
    if (disposed) return;
    const id = conversations.value.find((c) => c.id === route.query.open)?.id ?? conversations.value[0]?.id;
    if (id) await openConv(id);
    if (!disposed) pollTimer = setInterval(() => { if (!isWsConnected()) catchUp(); }, 3000);
  } catch {
    error.value = "会话列表加载失败，请刷新后重试。";
  } finally {
    initializing.value = false;
  }
});

onUnmounted(() => {
  disposed = true;
  if (pollTimer) clearInterval(pollTimer);
  offWs?.();
  disconnectUserWs();
});

async function send() {
  const id = currentId.value;
  const bodyText = text.value.trim();
  const draft = text.value;
  if (!id || !bodyText || sending.value || loading.value) return;
  sending.value = true;
  highlighted.value = "";
  error.value = "";
  try {
    const mentionAgentIds = extractMentionAgentIds(bodyText, agents.value);
    const msg = await api<Message>(`/api/v1/conversations/${id}/messages`, {
      method: "POST",
      body: JSON.stringify({ text: bodyText, clientMsgId: crypto.randomUUID(), ...(mentionAgentIds.length ? { mentionAgentIds } : {}) }),
    });
    if (text.value === draft) text.value = "";
    if (id === currentId.value) { upsert(msg); await scrollToMessage(); }
  } catch {
    error.value = "消息未能发送，请重试。";
  } finally {
    sending.value = false;
  }
}

async function doSearch() {
  const q = search.value.trim();
  if (!q || searching.value) return;
  searching.value = true;
  hits.value = null;
  error.value = "";
  try {
    const res = await api<{ rows: SearchHit[] }>(`/api/v1/search/messages?q=${encodeURIComponent(q)}`);
    hits.value = res.rows;
  } catch {
    error.value = "搜索失败，请重试。";
  } finally {
    searching.value = false;
  }
}

function openResult(hit: SearchHit) {
  hits.value = null;
  void openConv(hit.conversation_id, hit.id);
}
</script>

<template>
  <div class="workspace-grid">
    <section class="card">
      <h3>会话</h3>
      <p v-if="initializing" class="muted" role="status">加载中…</p>
      <p v-else-if="!conversations.length" class="muted">暂无会话。<router-link to="/contacts">打开通讯录</router-link></p>
      <button v-for="c in conversations" :key="c.id" type="button" class="list-button" :class="{ 'is-selected': c.id === currentId }" :aria-pressed="c.id === currentId" @click="openConv(c.id)">
        {{ c.title || (c.type === 'agent_dm' ? '智能体会话' : '会话') }}
      </button>
    </section>
    <section class="card chat-pane">
      <div class="chat-heading row">
        <h3>{{ current?.title || '消息' }}</h3>
        <small v-if="currentId" class="muted">{{ isWsConnected() ? '实时连接' : '正在同步' }}</small>
      </div>
      <form class="row" role="search" @submit.prevent="doSearch">
        <input v-model="search" class="input" type="search" aria-label="搜索消息" placeholder="搜索消息" />
        <button class="btn ghost" :disabled="!search.trim() || searching">{{ searching ? '搜索中…' : '搜索' }}</button>
      </form>
      <div v-if="hits" class="notice">
        <div class="row chat-heading"><strong>搜索结果 · {{ hits.length }}</strong><button type="button" class="btn ghost" @click="hits = null">关闭</button></div>
        <p v-if="!hits.length" class="muted">没有匹配的消息</p>
        <button v-for="hit in hits" :key="hit.id" class="list-button" type="button" @click="openResult(hit)">{{ hit.text }}</button>
      </div>
      <p v-if="error" class="notice danger" role="alert">{{ error }}</p>
      <div v-if="currentId" ref="log" class="chat-log">
        <p v-if="loading" class="empty" role="status">正在加载消息…</p>
        <p v-else-if="!messages.length && !error" class="empty">还没有消息</p>
        <div v-for="m in [...messages].reverse()" :id="`message-${m.id}`" :key="m.id" class="bubble" :class="{ mine: m.senderUserId === auth.user?.id, highlight: highlighted === m.id }">
          <small>{{ m.senderAgentId ? '智能体' : m.senderUserId === auth.user?.id ? '我' : '成员' }}{{ m._streaming ? ' · 生成中' : '' }}</small>
          {{ m.revokedAt ? '（已撤回）' : m.text }}
        </div>
      </div>
      <p v-else class="empty">{{ initializing ? '正在加载会话…' : '未选择会话' }}</p>
      <form v-if="currentId" class="row" @submit.prevent="send">
        <input v-model="text" class="input" aria-label="消息内容" placeholder="输入消息" :disabled="loading" />
        <button class="btn" :disabled="!text.trim() || sending || loading">{{ sending ? '发送中…' : '发送' }}</button>
      </form>
    </section>
  </div>
</template>
