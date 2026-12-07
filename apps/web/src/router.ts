import { createRouter, createWebHistory } from "vue-router";
import { getToken } from "./api";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/login", name: "login", component: () => import("./views/LoginView.vue") },
    { path: "/bootstrap", name: "bootstrap", component: () => import("./views/BootstrapView.vue") },
    { path: "/", redirect: "/messages" },
    { path: "/messages", component: () => import("./views/MessagesView.vue") },
    { path: "/contacts", component: () => import("./views/ContactsView.vue") },
    { path: "/approvals", component: () => import("./views/ApprovalsView.vue") },
    { path: "/spaces", component: () => import("./views/SpacesView.vue") },
    { path: "/me", component: () => import("./views/MeView.vue") },
  ],
});

router.beforeEach(async (to) => {
  if (to.name === "login" || to.name === "bootstrap") return true;
  if (!getToken()) return { name: "login" };
  return true;
});
