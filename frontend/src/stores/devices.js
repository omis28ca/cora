import { defineStore } from "pinia";
import { apiFetch, websocketUrl } from "../api.js";
import { useNotice } from "../composables/useNotice.js";
import { availabilityMessage } from "../utils/radioEvents.js";

export const useDevicesStore = defineStore("devices", {
  state: () => ({
    controllers: {
      zigbee: { status: "stopped" },
      zwave: { status: "stopped" },
      mqtt: { status: "stopped", subscriptions: [] },
      matter: { status: "stopped" },
      ble: { status: "stopped" },
    },
    devices: {},
    homeCategories: [],
    homeLayout: [],
    deviceOrders: {},
    connected: false,
    recoveryRevision: 0,
    error: null,
    socket: null,
  }),
  getters: {
    zigbee: (state) => Object.values(state.devices).filter((device) => device.protocol === "zigbee"),
    zwave: (state) => Object.values(state.devices).filter((device) => device.protocol === "zwave"),
    mqtt: (state) => Object.values(state.devices).filter((device) => device.protocol === "mqtt"),
    matter: (state) => Object.values(state.devices).filter((device) => device.protocol === "matter"),
    ble: (state) => Object.values(state.devices).filter((device) => device.protocol === "ble"),
  },
  actions: {
    applySnapshot(data) {
      this.homeCategories = data.homeCategories || [];
      this.homeLayout = data.homeLayout || [];
      this.deviceOrders = data.deviceOrders || {};
      this.controllers = data.controllers;
      this.devices = Object.fromEntries(data.devices.map((device) => [device.id, device]));
    },

    async fetchAll() {
      this.applySnapshot(await this.request("/api/devices"));
    },

    connectSocket() {
      if (this.socket && this.socket.readyState < WebSocket.CLOSING) return;
      const socket = new WebSocket(websocketUrl());
      this.socket = socket;

      socket.onopen = () => (this.connected = true);
      socket.onclose = (event) => {
        this.connected = false;
        this.socket = null;
        if (event.code === 1008) {
          window.location.replace("/signed-out");
          return;
        }
        setTimeout(() => this.connectSocket(), 2000); // simple reconnect
      };
      socket.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.type === "snapshot") {
          this.applySnapshot(msg);
        } else if (msg.type === "device-order") {
          this.applyDeviceOrder(msg);
        } else if (msg.type === "home-layout") {
          this.homeLayout = msg.homeLayout;
        } else if (msg.type === "home-categories") {
          this.homeCategories = msg.homeCategories;
          this.deviceOrders = msg.deviceOrders || {};
          this.homeLayout = msg.homeLayout;
        } else if (msg.type === "availability" || msg.type === "recovery") {
          this.recoveryRevision++;
          if (msg.type === "availability") {
            const tone = msg.availability === "online" ? "success" : msg.availability === "offline" ? "error" : "info";
            useNotice().show(availabilityMessage(msg), tone, 7500);
          }
        } else if (msg.type === "controller") {
          this.controllers = { ...this.controllers, [msg.protocol]: msg.controller };
        } else if (msg.type === "device" || msg.type === "device-added") {
          this.devices = { ...this.devices, [msg.device]: msg.data };
        } else if (msg.type === "device-removed") {
          const next = { ...this.devices };
          delete next[msg.device];
          this.devices = next;
        } else if (msg.type === "state" && msg.protocol === "zigbee") {
          const current = this.devices[msg.device] || { id: msg.device, protocol: "zigbee" };
          this.devices = {
            ...this.devices,
            [msg.device]: { ...current, state: msg.state, _lastUpdated: msg.timestamp },
          };
        } else if (msg.type === "state" && msg.protocol === "zwave") {
          this.devices = { ...this.devices, [msg.device]: msg.state };
        } else if (msg.type === "state" && msg.protocol === "mqtt") {
          const current = this.devices[msg.device] || { id: msg.device, protocol: "mqtt" };
          this.devices = {
            ...this.devices,
            [msg.device]: { ...current, state: msg.state, _lastUpdated: msg.timestamp },
          };
        } else if (msg.type === "state" && ["matter", "ble"].includes(msg.protocol)) {
          const current = this.devices[msg.device] || { id: msg.device, protocol: msg.protocol };
          this.devices = {
            ...this.devices,
            [msg.device]: { ...current, state: msg.state, _lastUpdated: msg.timestamp },
          };
        } else if (msg.type === "value-removed") {
          const current = this.devices[msg.device];
          if (!current) return;
          const values = { ...current.values };
          delete values[msg.path];
          this.devices = { ...this.devices, [msg.device]: { ...current, values } };
        }
      };
    },

    async request(url, options = {}) {
      this.error = null;
      try {
        const response = await apiFetch(url, {
          ...options,
          headers: options.body ? { "Content-Type": "application/json", ...options.headers } : options.headers,
        });
        const data = response.status === 204 ? null : await response.json().catch(() => null);
        if (!response.ok) {
          const message = data?.error || `Request failed (${response.status})`;
          // The server adds an actionable hint for radio/device failures.
          throw new Error(data?.hint ? `${message} — ${data.hint}` : message);
        }
        return data;
      } catch (error) {
        this.error = error.message || "Cannot reach the server";
        throw new Error(this.error);
      }
    },

    post(url, body = {}) {
      return this.request(url, { method: "POST", body: JSON.stringify(body) });
    },

    put(url, body = {}) {
      return this.request(url, { method: "PUT", body: JSON.stringify(body) });
    },

    sendZigbeeCommand(deviceId, payload, endpoint) {
      return this.post(`/api/devices/zigbee/${encodeURIComponent(deviceId)}/command`, {
        payload,
        endpoint,
      });
    },

    sendZwaveCommand(deviceId, valueId, value, options) {
      return this.post(`/api/devices/zwave/${encodeURIComponent(deviceId)}/value`, {
        valueId,
        value,
        options,
      });
    },

    setDeviceAlias(deviceId, alias) {
      return this.setDeviceDisplay(deviceId, { alias });
    },

    applyDeviceOrder({ category, ids }) {
      if (ids.length) this.deviceOrders[category] = ids;
      else delete this.deviceOrders[category];
    },

    async saveDeviceOrder(category, ids) {
      this.applyDeviceOrder(await this.put(`/api/home/categories/${encodeURIComponent(category)}/order`, { ids }));
    },

    async saveHomeLayout(homeLayout) {
      const result = await this.put("/api/home/layout", { homeLayout });
      this.homeLayout = result.homeLayout;
    },

    async saveHomeCategory(key, data) {
      const result = await this.request("/api/home/categories" + (key ? "/" + encodeURIComponent(key) : ""), {
        method: !data ? "DELETE" : key ? "PUT" : "POST",
        body: JSON.stringify(data),
      });
      this.homeCategories = result.homeCategories;
      return result.category;
    },

    async setDeviceDisplay(deviceId, display) {
      const result = await this.put(`/api/devices/${encodeURIComponent(deviceId)}/display`, display);
      // Update even if the socket disconnected while saving. Preserve newer sensor readings.
      const current = this.devices[deviceId];
      if (current && (current._lastUpdated ?? 0) <= result.device._lastUpdated) {
        const { name, alias, homeCategory, homeIcon } = result.device;
        this.devices[deviceId] = { ...current, name, alias, homeCategory, homeIcon };
      }
      return result;
    },

    sendMatterCommand(deviceId, payload, options) {
      return this.post(`/api/devices/matter/${encodeURIComponent(deviceId)}/command`, { payload, options });
    },

    sendBleCommand(deviceId, payload, options) {
      return this.post(`/api/devices/ble/${encodeURIComponent(deviceId)}/command`, { payload, options });
    },

    publishMqtt(topic, payload, options) {
      return this.post("/api/mqtt/publish", { topic, payload, options });
    },

    subscribeMqtt(topic, qos = 0) {
      return this.post("/api/mqtt/subscribe", { topic, qos });
    },

    unsubscribeMqtt(topic) {
      return this.post("/api/mqtt/unsubscribe", { topic });
    },

    listMqttSubscriptions() {
      return this.request("/api/mqtt/subscriptions");
    },

    listEvents({ limit = 100, protocol = "", device = "", recoveryOnly = false } = {}) {
      const params = new URLSearchParams();
      if (limit != null) params.set("limit", String(limit));
      if (protocol) params.set("protocol", protocol);
      if (device) params.set("device", device);
      if (recoveryOnly) params.set("recoveryOnly", "true");
      return this.request(`/api/events?${params.toString()}`);
    },

    permitZigbeeJoin(seconds) {
      return this.post("/api/controllers/zigbee/permit-join", { seconds });
    },

    retryDevice({ protocol, radioId }) {
      return this.post(`/api/controllers/${protocol}/devices/${encodeURIComponent(radioId)}/retry`);
    },

    interviewZigbee(deviceId) {
      return this.post(`/api/controllers/zigbee/devices/${encodeURIComponent(deviceId)}/interview`);
    },

    removeZigbee(deviceId, force = false) {
      return this.request(
        `/api/controllers/zigbee/devices/${encodeURIComponent(deviceId)}?force=${force}`,
        { method: "DELETE" }
      );
    },

    beginZwaveInclusion() {
      return this.post("/api/controllers/zwave/include");
    },

    beginZwaveExclusion() {
      return this.post("/api/controllers/zwave/exclude");
    },

    stopZwaveOperation() {
      return this.post("/api/controllers/zwave/stop");
    },

    respondToZwavePrompt(body) {
      return this.post("/api/controllers/zwave/inclusion/respond", body);
    },

    interviewZwave(deviceId) {
      return this.post(`/api/controllers/zwave/devices/${encodeURIComponent(deviceId)}/interview`);
    },

    rebuildZwaveRoutes(deviceId) {
      return this.post(`/api/controllers/zwave/devices/${encodeURIComponent(deviceId)}/rebuild-routes`);
    },

    listMatterNodes() {
      return this.request("/api/controllers/matter/nodes");
    },

    discoverMatter(timeoutSeconds = 15) {
      return this.post("/api/controllers/matter/discover", { timeoutSeconds });
    },

    commissionMatter(body) {
      return this.post("/api/controllers/matter/commission", body);
    },

    removeMatter(deviceId, force = false) {
      return this.request(
        `/api/controllers/matter/devices/${encodeURIComponent(deviceId)}?force=${force}`,
        { method: "DELETE" }
      );
    },

    cleanupVirtual(protocol, olderThanSeconds = 86400, dryRun = false) {
      return this.post(`/api/controllers/${encodeURIComponent(protocol)}/cleanup-virtual`, {
        olderThanSeconds,
        dryRun,
      });
    },

    backup(protocol) {
      return this.post(`/api/controllers/${protocol}/backup`);
    },
  },
});
