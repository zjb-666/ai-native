<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { useRouter } from "vue-router";
import { api } from "../api";

type Agent = { id: string; name: string; type: string; online?: boolean };
type CreatedAgent = { botId: string; botKey: string; installCommand: string };

const router = useRouter();
const agents = ref<Agent[]>([]);
const orgs = ref<{ orgId: string }[]>([]);
const name = ref("");
const type = ref("cursor");
const created = ref<CreatedAgent | null>(null);
const creating = ref(false);
const chatting = ref("");
const copied = ref(false);
const copyError = ref(false);
const actionError = ref("");
const agentLoading = ref(false);
const agentError = ref(false);
const orgLoading = ref(false);
const orgError = ref(false);
let agentRequest = 0;
let inFlight = false;
let pollTimer: ReturnType<typeof setInterval> | undefined;

async function refreshAgents(quiet = false) {
  if (agentLoading.value || (quiet && inFlight)) return;
  const request = ++agentRequest;
  inFlight = true;
  if (!quiet) agentLoading.value = true;
  try {
    const rows = await api<Agent[]>("/api/v1/agents");
    if (request === agentRequest) {
      agents.value = rows;
      agentError.value = false;
    }
  } catch {
    if (request === agentRequest) agentError.value = true;
  } finally {
    if (request === agentRequest) {
      inFlight = false;
      agentLoading.value = false;
    }
  }
}

async function refreshOrgs() {
  if (orgLoading.value) return;
  orgLoading.value = true;
  orgError.value = false;
  try {
    orgs.value = await api<{ orgId: string }[]>("/api/v1/orgs");
  } catch {
    orgError.value = true;
  } finally {
    orgLoading.value = false;
  }
}

function refresh() {
  void refreshAgents();
  void refreshOrgs();
}

onMounted(() => {
  refresh();
  pollTimer = setInterval(() => { void refreshAgents(true); }, 3000);
});
onUnmounted(() => clearInterval(pollTimer));

async function createAgent() {
  const orgId = orgs.value[0]?.orgId;
  if (!orgId || orgLoading.value || orgError.value || !name.value.trim() || creating.value || chatting.value || created.value) return;
  creating.value = true;
  actionError.value = "";
  try {
    created.value = await api<CreatedAgent>("/api/v1/agents", {
      method: "POST", body: JSON.stringify({ name: name.value.trim(), type: type.value, orgId }),
    });
    name.value = "";
    await refreshAgents(true);
  } catch {
    actionError.value = "无法确认智能体是否已创建，请先刷新通讯录。";
  } finally {
    creating.value = false;
  }
}

function dismissCredentials() {
  created.value = null;
  copied.value = false;
  copyError.value = false;
}

async function copyInstall() {
  const credentials = created.value;
  if (!credentials?.installCommand) return;
  copyError.value = false;
  try {
    await navigator.clipboard.writeText(credentials.installCommand);
    if (created.value === credentials) copied.value = true;
  } catch {
    if (created.value === credentials) copyError.value = true;
  }
}

async function startChat(agent: Agent) {
  const orgId = orgs.value[0]?.orgId;
  if (!orgId || orgError.value || orgLoading.value || !agent.online || agentError.value || chatting.value || creating.value) return;
  chatting.value = agent.id;
  actionError.value = "";
  try {
    const conv = await api<{ id: string }>("/api/v1/conversations", {
      method: "POST",
      body: JSON.stringify({ orgId, type: "agent_dm", title: agent.name, agentIds: [agent.id] }),
    });
    await router.push({ path: "/messages", query: { open: conv.id } });
  } catch {
    actionError.value = "无法打开会话，请检查消息列表后重试。";
  } finally {
    chatting.value = "";
  }
}
</script>

<template>
  <section class="card stack">
    <div class="row" style="justify-content: space-between">
      <h2>通讯录 · 智能体</h2>
      <button type="button" class="btn ghost" :disabled="agentLoading || orgLoading" @click="refresh">刷新</button>
    </div>
    <form class="row" @submit.prevent="createAgent">
      <input v-model="name" class="input" required aria-label="智能体名称" placeholder="智能体名称，如研发部电脑" :disabled="creating || !!created" />
      <select v-model="type" class="input" aria-label="智能体类型" :disabled="creating || !!created">
        <option value="hermes">Hermes</option>
        <option value="cursor">Cursor</option>
        <option value="codex">Codex</option>
        <option value="dsh">DSH</option>
        <option value="workbuddy">WorkBuddy</option>
        <option value="doubao">Doubao</option>
      </select>
      <button type="submit" class="btn" :disabled="orgLoading || orgError || !orgs.length || !name.trim() || creating || !!chatting || !!created">
        {{ creating ? '创建中…' : '创建智能体' }}
      </button>
    </form>
    <p v-if="actionError" class="notice danger" role="alert">{{ actionError }}</p>
    <p v-if="orgLoading" class="muted" role="status">正在加载组织…</p>
    <p v-else-if="orgError" class="notice danger" role="alert">无法加载组织，请刷新后重试。</p>
    <p v-else-if="!orgs.length" class="notice">加入组织后可创建智能体或发起会话。</p>
    <section v-if="created" class="notice stack" aria-label="智能体接入凭证">
      <p><strong>智能体已创建。</strong>在智能体所在设备运行接入命令，连接后状态将更新为在线。</p>
      <p>Bot ID：<code>{{ created.botId }}</code></p>
      <p>接入密钥仅在此处显示，关闭后不再可见。请勿公开分享密钥或接入命令。</p>
      <p style="overflow-wrap: anywhere">密钥：<code>{{ created.botKey }}</code></p>
      <div class="row">
        <button type="button" class="btn ghost" @click="copyInstall">{{ copied ? '已复制' : '复制接入命令' }}</button>
        <button type="button" class="btn ghost" @click="dismissCredentials">关闭凭证</button>
      </div>
      <p v-if="copyError" class="danger" role="alert">无法访问剪贴板，请手动复制以下命令。</p>
      <pre style="white-space: pre-wrap; overflow-wrap: anywhere; margin: 0">{{ created.installCommand }}</pre>
    </section>
    <p v-if="agentLoading" class="empty" role="status">正在加载智能体…</p>
    <p v-else-if="agentError" class="notice danger" role="alert">无法更新通讯录，暂不能确认在线状态。</p>
    <p v-else-if="!agents.length" class="empty">暂无智能体。</p>
    <div v-for="agent in agents" :key="agent.id" class="list-item row" style="justify-content: space-between">
      <div><strong>{{ agent.name }}</strong><span class="muted"> · {{ agent.type }}</span></div>
      <div class="row">
        <span :class="!agentError && agent.online ? '' : 'muted'">{{ agentError || agent.online == null ? '状态未知' : agent.online ? '在线' : '离线' }}</span>
        <button type="button" class="btn ghost" :disabled="agentError || !agent.online || orgLoading || orgError || !orgs.length || !!chatting || creating" @click="startChat(agent)">
          {{ chatting === agent.id ? '正在打开…' : '发消息' }}
        </button>
      </div>
    </div>
  </section>
</template>
