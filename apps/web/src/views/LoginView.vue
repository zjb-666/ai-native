<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { api } from "../api";
import { useAuthStore } from "../stores/auth";

const email = ref("");
const password = ref("");
const error = ref("");
const auth = useAuthStore();
const router = useRouter();

onMounted(async () => {
  const status = await api<{ needsBootstrap: boolean }>("/api/v1/bootstrap/status");
  if (status.needsBootstrap) router.replace({ name: "bootstrap" });
});

async function submit() {
  error.value = "";
  try {
    await auth.login(email.value, password.value);
    router.push("/messages");
  } catch (e) {
    error.value = String(e);
  }
}
</script>

<template>
  <div class="main" style="max-width: 420px; margin: 10vh auto">
    <h1>登录 NativeOffice</h1>
    <p class="muted">人担责，Agent 干活</p>
    <div class="card" style="display: grid; gap: 12px; margin-top: 16px">
      <input v-model="email" class="input" placeholder="邮箱" />
      <input v-model="password" class="input" type="password" placeholder="密码" />
      <button class="btn" @click="submit">登录</button>
      <p v-if="error" class="danger">{{ error }}</p>
    </div>
  </div>
</template>
