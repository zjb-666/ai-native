import { defineStore } from "pinia";
import { ref } from "vue";
import { api, setToken, getToken } from "../api";

export const useAuthStore = defineStore("auth", () => {
  const user = ref<{ id: string; email: string; displayName?: string } | null>(null);

  async function refreshMe() {
    if (!getToken()) {
      user.value = null;
      return null;
    }
    user.value = await api("/api/v1/me");
    return user.value;
  }

  async function login(email: string, password: string) {
    const res = await api<{ accessToken: string; user: { id: string; email: string; displayName: string } }>(
      "/api/v1/auth/login",
      { method: "POST", body: JSON.stringify({ email, password }) },
    );
    setToken(res.accessToken);
    user.value = res.user;
  }

  async function bootstrap(payload: { orgName: string; email: string; password: string; displayName: string }) {
    const res = await api<{ accessToken: string; user: { id: string; email: string; displayName: string } }>(
      "/api/v1/bootstrap",
      { method: "POST", body: JSON.stringify(payload) },
    );
    setToken(res.accessToken);
    user.value = res.user;
  }

  function logout() {
    setToken(null);
    user.value = null;
  }

  return { user, refreshMe, login, bootstrap, logout };
});
