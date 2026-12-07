<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { api } from "../api";
import { useAuthStore } from "../stores/auth";

type Approval = {
  id: string; actionSummary: string; impact: string; expiresAt: string; riskLevel: string;
  routedUserIds: string[] | null; command?: string | null; paths?: string[];
};
type Decision = "approved" | "rejected";
const auth = useAuthStore();
const items = ref<Approval[]>([]);
const loading = ref(false);
const loadError = ref(false);
const confirming = ref("");
const pending = ref<{ id: string; decision: Decision } | null>(null);
const actionError = ref("");
const result = ref("");
const voted = ref(new Set<string>());
const now = ref(Date.now());
let clock: ReturnType<typeof setInterval> | undefined;

async function load() {
  if (loading.value || pending.value) return;
  confirming.value = "";
  loading.value = true;
  loadError.value = false;
  try {
    const [rows] = await Promise.all([
      api<Approval[]>("/api/v1/approvals?status=pending"),
      auth.user ? Promise.resolve(auth.user) : auth.refreshMe(),
    ]);
    items.value = rows;
  } catch {
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
  clock = setInterval(() => { now.value = Date.now(); }, 1000);
});
onUnmounted(() => clearInterval(clock));

function mayDecide(approval: Approval) {
  return (approval.routedUserIds ?? []).includes(auth.user?.id ?? "");
}

async function decide(approval: Approval, decision: Decision, confirmL3 = false) {
  if (loading.value || loadError.value || pending.value || !mayDecide(approval)
      || Date.parse(approval.expiresAt) <= Date.now() || voted.value.has(approval.id)) return;
  actionError.value = "";
  result.value = "";
  if (approval.riskLevel === "L3" && decision === "approved" && !confirmL3) {
    confirming.value = approval.id;
    return;
  }
  if (confirmL3 && (approval.riskLevel !== "L3" || decision !== "approved" || confirming.value !== approval.id)) return;
  confirming.value = "";
  pending.value = { id: approval.id, decision };
  let refresh = false;
  try {
    const response = await api<{ ok: boolean; status: Decision | "pending_votes" }>(
      `/api/v1/approvals/${encodeURIComponent(approval.id)}/decide`,
      { method: "POST", body: JSON.stringify(confirmL3 ? { decision, confirmL3: true } : { decision }) },
    );
    if (!response.ok || (response.status !== decision && response.status !== "pending_votes")) {
      actionError.value = "无法确认审批结果，请刷新列表。";
    } else if (response.status === "pending_votes") {
      voted.value.add(approval.id);
      result.value = "已提交批准，等待其他审批人。";
    } else {
      items.value = items.value.filter((item) => item.id !== approval.id);
      result.value = decision === "approved" ? "已批准该请求。" : "已拒绝该请求。";
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes('"ALREADY_HANDLED_OR_EXPIRED"') || message.includes('"NOT_FOUND"')) {
      actionError.value = "此审批已处理、过期或不存在，列表已请求刷新。";
      refresh = true;
    } else if (message.includes('"NOT_ROUTING_TARGET"')) {
      actionError.value = "您没有权限处理此审批。";
    } else {
      actionError.value = "无法确认提交结果，请先刷新列表。";
    }
  } finally {
    pending.value = null;
  }
  if (refresh) await load();
}
</script>

<template>
  <section class="card stack">
    <div class="row" style="justify-content: space-between">
      <h2>待审批</h2>
      <button type="button" class="btn ghost" :disabled="loading || !!pending" @click="load">刷新</button>
    </div>
    <p v-if="actionError" class="notice danger" role="alert">{{ actionError }}</p>
    <p v-if="result" class="notice" role="status">{{ result }}</p>
    <p v-if="loading" class="empty" role="status">正在加载审批…</p>
    <p v-else-if="loadError" class="notice danger" role="alert">无法加载审批，请重试。</p>
    <p v-else-if="!items.length" class="empty">暂无待处理审批。</p>
    <article v-for="approval in items" :key="approval.id" class="list-item stack">
      <div class="row" style="justify-content: space-between">
        <strong>{{ approval.actionSummary }}</strong>
        <span :class="approval.riskLevel === 'L3' ? 'danger' : 'muted'">{{ approval.riskLevel }}</span>
      </div>
      <p v-if="approval.impact" class="muted">{{ approval.impact }}</p>
      <p class="muted">到期：{{ new Date(approval.expiresAt).toLocaleString() }}</p>
      <p v-if="Date.parse(approval.expiresAt) <= now" class="muted">已过期</p>
      <p v-else-if="!mayDecide(approval)" class="muted">未分配给您</p>
      <p v-else-if="voted.has(approval.id)" class="muted">已投票，等待其他审批人</p>
      <template v-else-if="confirming === approval.id">
        <div class="notice danger stack" role="group" aria-label="L3 审批确认">
          <strong>确认批准此 L3 高风险操作？</strong>
          <p v-if="approval.command" style="overflow-wrap: anywhere">命令：<code>{{ approval.command }}</code></p>
          <p v-if="approval.paths?.length" style="overflow-wrap: anywhere">路径：{{ approval.paths.join('、') }}</p>
          <div class="row">
            <button type="button" class="btn ghost" @click="confirming = ''">取消</button>
            <button type="button" class="btn" @click="decide(approval, 'approved', true)">确认批准</button>
          </div>
        </div>
      </template>
      <div v-else class="row">
        <button type="button" class="btn" :disabled="loading || loadError || !!pending" @click="decide(approval, 'approved')">
          {{ pending?.id === approval.id && pending.decision === 'approved' ? '提交中…' : '批准' }}
        </button>
        <button type="button" class="btn ghost" :disabled="loading || loadError || !!pending" @click="decide(approval, 'rejected')">
          {{ pending?.id === approval.id && pending.decision === 'rejected' ? '提交中…' : '拒绝' }}
        </button>
      </div>
    </article>
  </section>
</template>
