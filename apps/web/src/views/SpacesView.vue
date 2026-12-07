<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api } from "../api";

type Space = { id: string; name: string };
type Template = { key: string; name: string; description?: string };
type Task = { id: string; title: string; status: string };

const spaces = ref<Space[]>([]);
const templates = ref<Template[]>([]);
const orgs = ref<{ orgId: string }[]>([]);
const name = ref("");
const selected = ref("");
const selectedSpace = computed(() => spaces.value.find((space) => space.id === selected.value));
const tasks = ref<Task[]>([]);
const goal = ref("");
const loading = ref(false);
const loadError = ref("");
const templateError = ref(false);
const orgError = ref(false);
const taskLoading = ref(false);
const taskError = ref(false);
const creating = ref(false);
const createError = ref("");
const pending = ref("");
const actionError = ref("");
const result = ref("");
const sessionInstalls = ref<Record<string, string[]>>({});
let taskRequest = 0;

async function load() {
  if (loading.value || creating.value || pending.value) return;
  loading.value = true;
  loadError.value = "";
  try {
    const [spaceList, templateList, orgList] = await Promise.allSettled([
      api<Space[]>("/api/v1/spaces"),
      api<Template[]>("/api/v1/workflow-templates"),
      api<{ orgId: string }[]>("/api/v1/orgs"),
    ]);
    templateError.value = templateList.status === "rejected";
    orgError.value = orgList.status === "rejected";
    if (templateList.status === "fulfilled") templates.value = templateList.value;
    if (orgList.status === "fulfilled") orgs.value = orgList.value;
    if (spaceList.status === "fulfilled") {
      spaces.value = spaceList.value;
      if (selected.value && !selectedSpace.value) openSpace("");
    } else {
      loadError.value = "无法加载空间，请重试。";
    }
  } finally {
    loading.value = false;
  }
}

onMounted(load);

async function createSpace() {
  const orgId = orgs.value[0]?.orgId;
  if (!orgId || !name.value.trim() || creating.value || loading.value || orgError.value || pending.value) return;
  creating.value = true;
  createError.value = "";
  try {
    const space = await api<Space>("/api/v1/spaces", {
      method: "POST", body: JSON.stringify({ orgId, name: name.value.trim() }),
    });
    spaces.value = [...spaces.value, space];
    name.value = "";
    openSpace(space.id);
    result.value = `已创建空间：${space.name}`;
  } catch {
    createError.value = "空间创建请求失败，请刷新列表后重试。";
  } finally {
    creating.value = false;
  }
}

function openSpace(id: string) {
  if (pending.value || selected.value === id) return;
  selected.value = id;
  goal.value = "";
  tasks.value = [];
  actionError.value = "";
  result.value = "";
  void loadTasks();
}

async function loadTasks() {
  const id = selected.value;
  const request = ++taskRequest;
  taskError.value = false;
  taskLoading.value = !!id;
  if (!id) return;
  try {
    const rows = await api<Task[]>(`/api/v1/spaces/${encodeURIComponent(id)}/tasks`);
    if (request === taskRequest) tasks.value = rows;
  } catch {
    if (request === taskRequest) taskError.value = true;
  } finally {
    if (request === taskRequest) taskLoading.value = false;
  }
}

function installed(key: string) {
  return sessionInstalls.value[selected.value]?.includes(key) ?? false;
}

async function install(template: Template) {
  const id = selected.value;
  if (!selectedSpace.value || pending.value || loading.value || creating.value || templateError.value || installed(template.key)) return;
  pending.value = `install:${template.key}`;
  actionError.value = "";
  result.value = "";
  try {
    const response = await api<{ ok?: boolean; error?: string }>(`/api/v1/spaces/${encodeURIComponent(id)}/install-template`, {
      method: "POST", body: JSON.stringify({ templateKey: template.key }),
    });
    if (!response.ok) {
      actionError.value = response.error === "TEMPLATE_NOT_FOUND" ? "服务端找不到该模板。" : "未能安装模板。";
      return;
    }
    sessionInstalls.value[id] = [...(sessionInstalls.value[id] ?? []), template.key];
    result.value = `已安装模板：${template.name}`;
  } catch {
    actionError.value = "模板安装请求失败，无法确认是否已安装。";
  } finally {
    pending.value = "";
  }
}

async function decompose() {
  if (!selectedSpace.value || !goal.value.trim() || pending.value || loading.value || creating.value) return;
  pending.value = "decompose";
  actionError.value = "";
  result.value = "";
  try {
    const response = await api<{ plan: Task[] }>("/api/v1/scheduler/decompose", {
      method: "POST", body: JSON.stringify({ spaceId: selected.value, goal: goal.value.trim() }),
    });
    result.value = `已生成 ${response.plan.length} 项任务。`;
    goal.value = "";
    await loadTasks();
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    actionError.value = message.includes('"SCHEDULER_LLM_NOT_CONFIGURED"')
      ? "尚未配置调度 LLM，请联系管理员。"
      : message.includes('"SCHEDULER_DAILY_TOKEN_CAP"')
        ? "已达到今日调度用量上限。" : "拆解请求失败，请刷新任务列表后重试。";
  } finally {
    pending.value = "";
  }
}
</script>

<template>
  <div class="workspace-grid">
    <section class="card stack">
      <div class="row" style="justify-content: space-between">
        <h2>空间</h2>
        <button type="button" class="btn ghost" :disabled="loading || creating || !!pending" @click="load">刷新</button>
      </div>
      <form class="row" @submit.prevent="createSpace">
        <input v-model="name" class="input" required aria-label="空间名称" placeholder="空间名称" :disabled="creating" />
        <button class="btn" type="submit" :disabled="loading || creating || !!pending || orgError || !orgs.length || !name.trim()">
          {{ creating ? '创建中…' : '新建空间' }}
        </button>
      </form>
      <p v-if="createError" class="notice danger" role="alert">{{ createError }}</p>
      <p v-if="loading" class="empty" role="status">正在加载空间…</p>
      <template v-else>
        <p v-if="orgError" class="notice danger" role="alert">无法加载组织，暂不能创建空间。</p>
        <p v-else-if="!orgs.length" class="notice">加入组织后可创建空间。</p>
        <p v-if="loadError" class="notice danger" role="alert">{{ loadError }}</p>
        <p v-else-if="!spaces.length" class="empty">暂无空间。</p>
      </template>
      <button
        v-for="space in spaces" :key="space.id" type="button" class="list-item list-button"
        :class="{ 'is-selected': selected === space.id }" :aria-pressed="selected === space.id"
        :disabled="!!pending || creating" @click="openSpace(space.id)"
      >{{ space.name }}</button>
    </section>

    <section class="card stack">
      <h2>{{ selectedSpace?.name ?? '产研工作台' }}</h2>
      <template v-if="selectedSpace">
        <p v-if="actionError" class="notice danger" role="alert">{{ actionError }}</p>
        <p v-if="result" class="notice" role="status">{{ result }}</p>
        <h3>工作流模板</h3>
        <p v-if="loading" class="empty" role="status">正在加载模板…</p>
        <p v-else-if="templateError" class="notice danger" role="alert">无法加载模板，请刷新空间。</p>
        <p v-else-if="!templates.length" class="empty">暂无模板。</p>
        <div v-else v-for="template in templates" :key="template.key" class="list-item row" style="justify-content: space-between">
          <div><strong>{{ template.name }}</strong><div class="muted">{{ template.description }}</div></div>
          <button type="button" class="btn ghost" :disabled="!!pending || creating || installed(template.key)" @click="install(template)">
            {{ pending === `install:${template.key}` ? '安装中…' : installed(template.key) ? '本次已安装' : '安装' }}
          </button>
        </div>
        <h3>超级智能体拆解</h3>
        <form class="row" @submit.prevent="decompose">
          <input v-model="goal" class="input" required aria-label="拆解目标" placeholder="一句话目标" :disabled="pending === 'decompose'" />
          <button type="submit" class="btn" :disabled="!goal.trim() || !!pending || loading || creating">
            {{ pending === 'decompose' ? '拆解中…' : '拆解目标' }}
          </button>
        </form>
        <div class="row" style="justify-content: space-between">
          <h3>任务</h3>
          <button type="button" class="btn ghost" :disabled="taskLoading || !!pending" @click="loadTasks">刷新任务</button>
        </div>
        <p v-if="taskLoading" class="empty" role="status">正在加载任务…</p>
        <p v-else-if="taskError" class="notice danger" role="alert">无法更新任务列表，请重试。</p>
        <p v-else-if="!tasks.length" class="empty">此空间暂无任务。</p>
        <div v-for="task in tasks" :key="task.id" class="list-item row" style="justify-content: space-between">
          <strong>{{ task.title }}</strong><span class="muted">{{ task.status }}</span>
        </div>
      </template>
      <p v-else class="empty">{{ loading ? '正在加载工作台…' : '选择一个空间查看任务。' }}</p>
    </section>
  </div>
</template>
