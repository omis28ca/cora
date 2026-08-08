import { defineStore } from "pinia";
import { apiFetch } from "../api.js";

const DEFAULT_WIDGETS = [
  { id: "w-zigbee-count", type: "zigbee-count", title: "Zigbee devices", config: {} },
  { id: "w-zwave-count", type: "zwave-count", title: "Z-Wave nodes", config: {} },
  { id: "w-matter-count", type: "matter-count", title: "Matter devices", config: {} },
  { id: "w-rules-enabled", type: "rules-enabled", title: "Active rules", config: {} },
  { id: "w-recent-zigbee", type: "recent-zigbee", title: "Recent Zigbee activity", config: { limit: 8 } },
];

const DEFAULT_LAYOUTS = {
  version: 1,
  currentArea: "overview",
  areas: {
    overview: DEFAULT_WIDGETS,
    living: [
      { id: "w-living-mqtt", type: "mqtt-count", title: "Living MQTT devices", config: {} },
      { id: "w-living-rules", type: "rules-enabled", title: "Living room rules", config: {} },
    ],
  },
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export const DASHBOARD_WIDGET_LIBRARY = [
  { type: "zigbee-count", label: "Zigbee count" },
  { type: "zwave-count", label: "Z-Wave count" },
  { type: "matter-count", label: "Matter count" },
  { type: "ble-count", label: "BLE count" },
  { type: "mqtt-count", label: "MQTT count" },
  { type: "rules-enabled", label: "Enabled rules" },
  { type: "recent-zigbee", label: "Recent Zigbee table" },
  { type: "recent-matter", label: "Recent Matter table" },
];

export const useDashboardsStore = defineStore("dashboards", {
  state: () => ({
    layouts: clone(DEFAULT_LAYOUTS),
    loading: false,
    error: null,
  }),
  getters: {
    areaNames: (state) => Object.keys(state.layouts.areas || {}),
    currentArea: (state) => state.layouts.currentArea || "overview",
    currentWidgets: (state) => state.layouts.areas?.[state.layouts.currentArea] || [],
  },
  actions: {
    ensureArea(name) {
      const area = String(name || "").trim();
      if (!area) return;
      if (!this.layouts.areas[area]) this.layouts.areas[area] = [];
    },

    setCurrentArea(name) {
      this.ensureArea(name);
      this.layouts.currentArea = name;
    },

    addArea(name) {
      this.ensureArea(name);
      this.layouts.currentArea = name;
    },

    renameArea(from, to) {
      const next = String(to || "").trim();
      if (!next || !this.layouts.areas[from] || this.layouts.areas[next]) return false;
      this.layouts.areas[next] = this.layouts.areas[from];
      delete this.layouts.areas[from];
      if (this.layouts.currentArea === from) this.layouts.currentArea = next;
      return true;
    },

    removeArea(name) {
      if (name === "overview") return false;
      if (!this.layouts.areas[name]) return false;
      delete this.layouts.areas[name];
      if (this.layouts.currentArea === name) this.layouts.currentArea = "overview";
      return true;
    },

    addWidget(area, type) {
      this.ensureArea(area);
      const id = `w-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      this.layouts.areas[area].push({ id, type, title: "", config: {} });
    },

    removeWidget(area, widgetId) {
      if (!this.layouts.areas[area]) return;
      this.layouts.areas[area] = this.layouts.areas[area].filter((widget) => widget.id !== widgetId);
    },

    moveWidget(area, fromIndex, toIndex) {
      const list = this.layouts.areas[area];
      if (!Array.isArray(list)) return;
      if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= list.length || toIndex >= list.length) return;
      const copy = [...list];
      const [item] = copy.splice(fromIndex, 1);
      copy.splice(toIndex, 0, item);
      this.layouts.areas[area] = copy;
    },

    async request(url, options = {}) {
      this.error = null;
      const response = await apiFetch(url, {
        ...options,
        headers: options.body ? { "Content-Type": "application/json", ...options.headers } : options.headers,
      });
      const data = response.status === 204 ? null : await response.json().catch(() => null);
      if (!response.ok) {
        this.error = data?.error || `Request failed (${response.status})`;
        throw new Error(this.error);
      }
      return data;
    },

    async load() {
      this.loading = true;
      try {
        const saved = await this.request("/api/dashboard-layouts");
        this.layouts = clone(saved || DEFAULT_LAYOUTS);
      } catch {
        this.layouts = clone(DEFAULT_LAYOUTS);
      } finally {
        this.loading = false;
      }
    },

    async save() {
      const saved = await this.request("/api/dashboard-layouts", {
        method: "PUT",
        body: JSON.stringify(this.layouts),
      });
      this.layouts = clone(saved || this.layouts);
    },
  },
});

