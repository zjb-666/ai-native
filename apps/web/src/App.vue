<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import { useI18n } from "vue-i18n";
import { useAuthStore } from "./stores/auth";

const route = useRoute();
const auth = useAuthStore();
const { t } = useI18n();
const showNav = computed(() => !["login", "bootstrap"].includes(String(route.name)));
const sections = [
  { key: "messages", icon: "M20 11a7 7 0 0 1-7 7H9l-5 3 1-5a7 7 0 0 1 4-12h4a7 7 0 0 1 7 7Z" },
  { key: "contacts", icon: "M4 5h16v14H4z M8 9h2 M8 13h2 M13 9h4 M13 13h4" },
  { key: "approvals", icon: "M12 3l8 4v5c0 4-3 7-8 9-5-2-8-5-8-9V7z M8 12l3 3 5-6" },
  { key: "spaces", icon: "M3 7V5h6l2 2h10v12H3z" },
  { key: "me", icon: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2" },
];
</script>

<template>
  <div v-if="!showNav">
    <router-view />
  </div>
  <div v-else class="shell">
    <aside class="side">
      <div class="brand"><span class="brand-mark" aria-hidden="true">N</span>{{ t("appName") }}</div>
      <nav class="nav" aria-label="主导航">
        <router-link v-for="section in sections" :key="section.key" :to="`/${section.key}`">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="section.icon" /></svg>
          {{ t(`nav.${section.key}`) }}
        </router-link>
      </nav>
      <p class="side-account">
        {{ auth.user?.displayName || auth.user?.email }}
      </p>
    </aside>
    <main class="main">
      <router-view />
    </main>
  </div>
</template>
