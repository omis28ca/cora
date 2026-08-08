import { defineStore } from "pinia";
import { apiFetch } from "../api.js";

export const useRulesStore = defineStore("rules", {
  state: () => ({
    rules: [],
    error: null,
  }),
  actions: {
    async request(url, options = {}) {
      this.error = null;
      try {
        const response = await apiFetch(url, options);
        const data = response.status === 204 ? null : await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
        return data;
      } catch (error) {
        this.error = error.message || "Cannot reach the server";
        throw error;
      }
    },

    async fetchAll() {
      this.rules = await this.request("/api/rules");
    },
    async create(rule) {
      const created = await this.request("/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(rule),
      });
      this.rules.push(created);
      return created;
    },
    async update(id, updates) {
      const updated = await this.request(`/api/rules/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      this.rules = this.rules.map((r) => (r.id === id ? updated : r));
      return updated;
    },
    async remove(id) {
      await this.request(`/api/rules/${id}`, { method: "DELETE" });
      this.rules = this.rules.filter((r) => r.id !== id);
    },
  },
});
