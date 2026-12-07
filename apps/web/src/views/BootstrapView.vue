<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import { useAuthStore } from "../stores/auth";

const orgName = ref("我的公司");
const displayName = ref("管理员");
const email = ref("");
const password = ref("");
const error = ref("");
const auth = useAuthStore();
const router = useRouter();

async function submit() {
  error.value = "";
  try {
    await auth.bootstrap({
      orgName: orgName.value,
      displayName: displayName.value,
      email: email.value,
      password: password.value,
    });
    router.push("/messages");
  } catch (e) {
    error.value = String(e);
  }
}
</script>

<template>
  <div class="main" style="max-width: 480px; margin: 8vh auto">
    <h1>首任管理员向导</h1>
    <p class="muted">创建默认租户与组织，开始私有化部署。</p>
    <div class="card" style="display: grid; gap: 12px; margin-top: 16px">
      <input v-model="orgName" class="input" placeholder="组织名称" />
      <input v-model="displayName" class="input" placeholder="显示名" />
      <input v-model="email" class="input" placeholder="管理员邮箱" />
      <input v-model="password" class="input" type="password" placeholder="密码（至少 8 位）" />
      <button class="btn" @click="submit">创建并进入</button>
      <p v-if="error" class="danger">{{ error }}</p>
    </div>
  </div>
</template>
