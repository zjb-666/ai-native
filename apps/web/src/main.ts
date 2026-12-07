import { createApp } from "vue";
import { createPinia } from "pinia";
import { createI18n } from "vue-i18n";
import App from "./App.vue";
import { router } from "./router";
import "./styles.css";

const i18n = createI18n({
  legacy: false,
  locale: "zh-CN",
  messages: {
    "zh-CN": {
      appName: "NativeOffice",
      nav: { messages: "消息", contacts: "通讯录", approvals: "审批", spaces: "空间", me: "我的" },
    },
    en: {
      appName: "NativeOffice",
      nav: { messages: "Messages", contacts: "Contacts", approvals: "Approvals", spaces: "Spaces", me: "Me" },
    },
  },
});

createApp(App).use(createPinia()).use(router).use(i18n).mount("#app");
