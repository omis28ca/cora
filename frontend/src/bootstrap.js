import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import router from "./router/index.js";
import { useDarkModeStore } from "./stores/darkMode.js";
import { defaultDocumentTitle } from "./config.js";
import "./css/main.css";

const app = createApp(App);
app.use(createPinia());
app.use(router);

router.beforeEach((to) => {
  document.title = to.meta.title
    ? `${to.meta.title} — ${defaultDocumentTitle}`
    : defaultDocumentTitle;
});

app.mount("#app");

// Apply persisted dark-mode preference on load
const darkMode = useDarkModeStore();
darkMode.set(darkMode.isEnabled);
