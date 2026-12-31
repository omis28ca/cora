<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import CardBox from "../components/CardBox.vue";
import PushAlerts from "../components/PushAlerts.vue";
import BaseButton from "../components/BaseButton.vue";
import AppNotice from "../components/AppNotice.vue";
import { useDevicesStore } from "../stores/devices.js";
import { useNotice } from "../composables/useNotice.js";
import { availabilityMessage, recoveryMessage } from "../utils/radioEvents.js";

const devices = useDevicesStore();
const loading = ref(false);
const events = ref([]);
const limit = ref(100);
const protocol = ref("");
const device = ref("");
const recoveryOnly = ref(false);
let recoveryTimer;
let requestId = 0;
const autoRefresh = ref(false);
const autoRefreshSeconds = ref(5);
const expandedEventIds = ref(new Set());
let refreshTimer = null;
const { show: showNotice } = useNotice();
const EVENTS_PREFS_KEY = "cora-events-preferences";

function loadPreferences() {
  try {
    const raw = sessionStorage.getItem(EVENTS_PREFS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Number.isFinite(Number(parsed.limit))) {
      limit.value = Math.max(1, Math.min(1000, Number(parsed.limit)));
    }
    if (["", "zigbee", "zwave", "mqtt"].includes(parsed.protocol)) {
      protocol.value = parsed.protocol;
    }
    if (typeof parsed.device === "string") {
      device.value = parsed.device;
    }
    recoveryOnly.value = Boolean(parsed.recoveryOnly);
    autoRefresh.value = Boolean(parsed.autoRefresh);
    if (Number.isFinite(Number(parsed.autoRefreshSeconds))) {
      autoRefreshSeconds.value = Math.max(1, Math.min(60, Number(parsed.autoRefreshSeconds)));
    }
  } catch {
    // Ignore corrupted preference data and keep defaults.
  }
}

function savePreferences() {
  const payload = {
    limit: limit.value,
    protocol: protocol.value,
    device: device.value,
    recoveryOnly: recoveryOnly.value,
    autoRefresh: autoRefresh.value,
    autoRefreshSeconds: autoRefreshSeconds.value,
  };
  sessionStorage.setItem(EVENTS_PREFS_KEY, JSON.stringify(payload));
}

function resetFilters() {
  limit.value = 100;
  protocol.value = "";
  device.value = "";
  recoveryOnly.value = false;
  autoRefresh.value = false;
  autoRefreshSeconds.value = 5;
  stopAutoRefresh();
  sessionStorage.removeItem(EVENTS_PREFS_KEY);
  showNotice("Filters reset to defaults", "success");
  refreshEvents().catch(() => {});
}

async function refreshEvents() {
  const id = ++requestId;
  loading.value = true;
  try {
    const response = await devices.listEvents({
      limit: Number(limit.value),
      protocol: protocol.value,
      device: device.value.trim(),
      recoveryOnly: recoveryOnly.value,
    });
    if (id === requestId) events.value = response?.events || [];
  } catch {
    // The shared devices store writes API errors to devices.error.
  } finally {
    if (id === requestId) loading.value = false;
  }
}

function formatTime(timestamp) {
  if (!timestamp) return "-";
  return new Date(timestamp).toLocaleString();
}

function eventName(event) {
  return devices.devices[event.device]?.name || event.name;
}

function eventPreview(event) {
  if (event.type === "availability") return availabilityMessage({ ...event, name: eventName(event) });
  if (event.type === "recovery") return recoveryMessage(event);
  const preview = {
    type: event.type,
    protocol: event.protocol,
    device: event.device,
    timestamp: event.timestamp,
  };
  if ("value" in event) preview.value = event.value;
  if (event.state) preview.state = event.state;
  return JSON.stringify(preview);
}

function fullEvent(event) {
  return JSON.stringify(event, null, 2);
}

function toggleExpanded(eventId) {
  const next = new Set(expandedEventIds.value);
  if (next.has(eventId)) next.delete(eventId);
  else next.add(eventId);
  expandedEventIds.value = next;
}

function isExpanded(eventId) {
  return expandedEventIds.value.has(eventId);
}

const clampedIntervalSeconds = computed(() => {
  const value = Number(autoRefreshSeconds.value);
  if (!Number.isFinite(value)) return 5;
  return Math.max(1, Math.min(value, 60));
});

function stopAutoRefresh() {
  if (!refreshTimer) return;
  clearInterval(refreshTimer);
  refreshTimer = null;
}

function startAutoRefresh() {
  stopAutoRefresh();
  refreshTimer = setInterval(() => {
    refreshEvents().catch(() => {});
  }, clampedIntervalSeconds.value * 1000);
}

function applyAutoRefresh() {
  if (!autoRefresh.value) {
    stopAutoRefresh();
    return;
  }
  startAutoRefresh();
}

function downloadEvents() {
  const blob = new Blob([`${JSON.stringify(events.value, null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  anchor.href = url;
  anchor.download = `cora-events-${stamp}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

onMounted(() => {
  loadPreferences();
  applyAutoRefresh();
  refreshEvents().catch(() => {});
});

onBeforeUnmount(() => {
  clearTimeout(recoveryTimer);
  stopAutoRefresh();
});

watch(() => devices.recoveryRevision, () => {
  if (!recoveryOnly.value) return;
  clearTimeout(recoveryTimer);
  recoveryTimer = setTimeout(refreshEvents, 250);
});

watch([limit, protocol, device, recoveryOnly, autoRefresh, autoRefreshSeconds], () => {
  savePreferences();
});
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold text-gray-800 dark:text-gray-100">Events</h1>
        <p class="text-sm text-gray-400 mt-1">Persisted event history from the database.</p>
      </div>
      <div class="flex items-center gap-2">
        <BaseButton variant="ghost" :disabled="loading || events.length === 0" @click="downloadEvents">Export JSON</BaseButton>
        <BaseButton :disabled="loading" @click="refreshEvents">
          {{ loading ? "Refreshing..." : "Refresh" }}
        </BaseButton>
      </div>
    </div>

    <AppNotice v-if="devices.error" tone="error">
      {{ devices.error }}
    </AppNotice>

    <PushAlerts />
    <CardBox title="Filters">
      <form class="grid grid-cols-1 md:grid-cols-[140px_180px_1fr_auto] gap-3" @submit.prevent="refreshEvents">
        <input
          v-model.number="limit"
          type="number"
          min="1"
          max="1000"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
          placeholder="Limit"
        />
        <select
          v-model="protocol"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
        >
          <option value="">All protocols</option>
          <option value="zigbee">zigbee</option>
          <option value="zwave">zwave</option>
          <option value="mqtt">mqtt</option>
        </select>
        <input
          v-model="device"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 font-mono text-xs"
          placeholder="Device ID filter, e.g. mqtt:home/lab/sensor/temperature"
        />
        <BaseButton type="submit" :disabled="loading">Apply</BaseButton>
      </form>
      <div class="mt-2 flex flex-wrap items-center justify-between gap-2">
        <label class="flex items-center gap-2 text-sm">
          <input v-model="recoveryOnly" type="checkbox" @change="refreshEvents" />
          Recovery and availability only
        </label>
        <BaseButton type="button" variant="ghost" :disabled="loading" @click="resetFilters">Reset filters</BaseButton>
      </div>
      <div class="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <label class="flex items-center gap-2">
          <input v-model="autoRefresh" type="checkbox" @change="applyAutoRefresh" />
          Auto refresh
        </label>
        <label class="flex items-center gap-2">
          Every
          <input
            v-model.number="autoRefreshSeconds"
            type="number"
            min="1"
            max="60"
            class="w-20 rounded border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-2 py-1"
            @change="applyAutoRefresh"
          />
          sec
        </label>
      </div>
    </CardBox>

    <CardBox :title="recoveryOnly ? 'Device recovery · Live' : 'Recent events'">
      <div v-if="events.length === 0" class="text-sm text-gray-400">No events recorded yet.</div>
      <div v-else class="overflow-x-auto">
        <table class="w-full min-w-[680px] text-sm text-left">
          <thead>
            <tr class="text-left text-gray-400 border-b border-gray-100 dark:border-gray-700">
              <th class="py-2 font-medium">Time</th>
              <th class="py-2 font-medium">Type</th>
              <th class="py-2 font-medium">Protocol</th>
              <th class="py-2 font-medium">Device</th>
              <th class="py-2 font-medium">Preview</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="event in events" :key="event.id">
              <tr class="border-b border-gray-50 dark:border-gray-700/50 align-top">
                <td class="py-2 pr-3 text-xs text-gray-500 whitespace-nowrap">{{ formatTime(event.timestamp) }}</td>
                <td class="py-2 pr-3 text-gray-700 dark:text-gray-200">{{ event.type }}</td>
                <td class="py-2 pr-3 text-gray-500">{{ event.protocol || "-" }}</td>
                <td class="py-2 pr-3 text-xs text-gray-500">
                  <div v-if="eventName(event)" class="font-medium text-gray-700 dark:text-gray-200">{{ eventName(event) }}</div>
                  <span class="font-mono break-all">{{ event.device || "-" }}</span>
                </td>
                <td class="py-2 text-xs" :class="event.type === 'recovery' || event.type === 'availability'
                  ? (event.availability === 'online' || event.outcome === 'responded' ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300')
                  : 'font-mono text-gray-500 break-all'">
                  <div class="flex items-start justify-between gap-2">
                    <span>{{ eventPreview(event) }}</span>
                    <button
                      type="button"
                      class="text-blue-600 dark:text-blue-400 whitespace-nowrap"
                      @click="toggleExpanded(event.id)"
                    >
                      {{ isExpanded(event.id) ? "Hide" : "Expand" }}
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="isExpanded(event.id)" class="border-b border-gray-50 dark:border-gray-700/50">
                <td class="pb-3" colspan="5">
                  <pre class="text-xs rounded bg-gray-50 dark:bg-gray-800 p-3 overflow-x-auto">{{ fullEvent(event) }}</pre>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </CardBox>
  </div>
</template>








