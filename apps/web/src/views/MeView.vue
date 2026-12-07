<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { api } from "../api";
import { useAuthStore } from "../stores/auth";

type Settings = {
  multiTenant: boolean; schedulerConfigured: boolean; publicWsUrl: string;
  organizations: { id: string; name: string }[];
};
const settings = ref<Settings | null>(null);
const orgId = ref("");
const inviteEmail = ref("");
const inviteUrl = ref("");
const loading = ref(false);
const profileError = ref(false);
const settingsError = ref("");
const inviting = ref(false);
const inviteError = ref("");
const copyStatus = ref("");
const signingOut = ref(false);
const auth = useAuthStore();
const router = useRouter();

async function load() {
  if (loading.value || inviting.value || signingOut.value) return;
  loading.value = true;
  settingsError.value = "";
  profileError.value = false;
  try {
    const [profile, admin] = await Promise.allSettled([
      auth.user ? Promise.resolve(auth.user) : auth.refreshMe(),
      api<Settings>("/api/v1/admin/settings"),
    ]);
    profileError.value = profile.status === "rejected";
    if (admin.status === "fulfilled") {
      settings.value = admin.value;
      if (!admin.value.organizations.some((org) => org.id === orgId.value)) {
        orgId.value = admin.value.organizations[0]?.id ?? "";
      }
    } else {
      settings.value = null;
      inviteUrl.value = "";
      const message = admin.reason instanceof Error ? admin.reason.message : "";
      settingsError.value = message.includes('"Forbidden"')
        ? "只有管理员可查看系统设置和生成邀请。" : "无法加载系统设置，请刷新后重试。";
    }
  } finally {
    loading.value = false;
  }
}

onMounted(load);

async function invite() {
  if (!orgId.value || !inviteEmail.value.trim() || inviting.value || loading.value || signingOut.value) return;
  inviting.value = true;
  inviteError.value = "";
  inviteUrl.value = "";
  copyStatus.value = "";
  try {
    const res = await api<{ acceptUrl: string }>("/api/v1/admin/invitations", {
      method: "POST", body: JSON.stringify({ orgId: orgId.value, email: inviteEmail.value.trim() }),
    });
    if (!res.acceptUrl) {
      inviteError.value = "服务端未返回邀请链接。";
      return;
    }
    inviteUrl.value = res.acceptUrl;
  } catch {
    inviteError.value = "无法生成邀请，请检查邮箱或权限后重试。";
  } finally {
    inviting.value = false;
  }
}

async function copyInvite() {
  const url = inviteUrl.value;
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    if (inviteUrl.value === url) copyStatus.value = "邀请链接已复制。";
  } catch {
    if (inviteUrl.value === url) copyStatus.value = "无法访问剪贴板，请手动复制链接。";
  }
}

async function logout() {
  if (signingOut.value || inviting.value || loading.value) return;
  signingOut.value = true;
  inviteUrl.value = "";
  auth.logout();
  try {
    await router.replace({ name: "login" });
  } finally {
    signingOut.value = false;
  }
}
</script>

<template>
  <section class="card stack">
    <div class="row" style="justify-content: space-between">
      <h2>我的账号</h2>
      <button type="button" class="btn ghost" :disabled="loading || inviting || signingOut" @click="logout">{{ signingOut ? '正在退出…' : '退出登录' }}</button>
    </div>
    <div v-if="auth.user">
      <strong v-if="auth.user.displayName">{{ auth.user.displayName }}</strong>
      <p>{{ auth.user.email }}</p>
    </div>
    <p v-else-if="loading" class="empty" role="status">正在加载账号…</p>
    <p v-else-if="profileError" class="notice danger" role="alert">无法加载账号，请刷新设置后重试。</p>
    <p v-else class="empty">当前无账号信息。</p>

    <div class="row" style="justify-content: space-between">
      <h3>系统管理</h3>
      <button type="button" class="btn ghost" :disabled="loading || inviting || signingOut" @click="load">刷新设置</button>
    </div>
    <p v-if="loading" class="empty" role="status">正在加载系统设置…</p>
    <p v-else-if="settingsError" class="notice" role="status">{{ settingsError }}</p>
    <template v-else-if="settings">
      <p>多租户：{{ settings.multiTenant ? '开启' : '关闭（私有化）' }}</p>
      <p>调度 LLM：{{ settings.schedulerConfigured ? '已配置' : '未配置' }}</p>
      <p style="overflow-wrap: anywhere">WS：{{ settings.publicWsUrl || '未配置' }}</p>
      <h3>邀请同事</h3>
      <p v-if="!settings.organizations.length" class="empty">暂无可发出邀请的组织。</p>
      <form v-else class="row" @submit.prevent="invite">
        <select v-model="orgId" class="input" aria-label="邀请组织" :disabled="inviting">
          <option v-for="org in settings.organizations" :key="org.id" :value="org.id">{{ org.name }}</option>
        </select>
        <input v-model.trim="inviteEmail" type="email" class="input" required autocomplete="email" aria-label="受邀人邮箱" placeholder="受邀人邮箱" :disabled="inviting" />
        <button type="submit" class="btn" :disabled="inviting || signingOut || !orgId || !inviteEmail">{{ inviting ? '生成中…' : '生成邀请' }}</button>
      </form>
      <p v-if="inviteError" class="notice danger" role="alert">{{ inviteError }}</p>
      <section v-if="inviteUrl" class="notice stack">
        <p role="status">邀请链接已生成，请只发送给受邀人。</p>
        <div class="row">
          <input :value="inviteUrl" class="input" aria-label="邀请链接" readonly />
          <button type="button" class="btn ghost" @click="copyInvite">复制链接</button>
        </div>
        <p v-if="copyStatus" role="status">{{ copyStatus }}</p>
      </section>
    </template>
  </section>
</template>
