import { createRouter, createWebHistory } from "vue-router";

const routes = [
  {
    path: "/",
    name: "home",
    component: () => import("../views/HomeView.vue"),
    // Kiosk/wall-panel page: rendered edge-to-edge without the nav chrome.
    meta: { title: "Home", immersive: true },
  },
  {
    path: "/dashboard",
    name: "dashboard",
    component: () => import("../views/DashboardView.vue"),
    meta: { title: "Dashboard" },
  },
  {
    path: "/devices",
    name: "devices",
    component: () => import("../views/DevicesView.vue"),
    meta: { title: "Devices" },
  },
  {
    path: "/rules",
    name: "rules",
    component: () => import("../views/RulesView.vue"),
    meta: { title: "Rules" },
  },
  {
    path: "/events",
    name: "events",
    component: () => import("../views/EventsView.vue"),
    meta: { title: "Events" },
  },
  {
    path: "/settings",
    name: "settings",
    component: () => import("../views/SettingsView.vue"),
    meta: { title: "Settings" },
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

export default router;
