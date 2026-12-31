<script setup>
import { computed, ref, watch } from "vue";
import { useDevicesStore } from "../stores/devices.js";
import BaseButton from "./BaseButton.vue";
import HomeIcon from "./HomeIcon.vue";

const props = defineProps({
  device: Object, info: Object, now: Number, loading: Boolean, busy: Boolean, compact: String,
});
const emit = defineEmits(["refresh"]);
const devices = useDevicesStore();
const running = ref(false);
const result = ref("");
const expiresAt = ref(0);
watch(() => props.info?.lastSeen, () => { if (result.value === "No response.") result.value = ""; });
const checking = computed(() => running.value || props.info?.checking);
const passive = computed(() => props.info?.mode === "passive");
const controller = computed(() => devices.controllers[props.device.protocol]);
const unavailable = computed(() => controller.value.status !== "ready" || !devices.connected);
const status = computed(() => {
  if (unavailable.value) return "Disconnected";
  if (!props.info) return props.loading ? "Loading…" : "Unavailable";
  if (checking.value) return "Checking…";
  if (props.info.paused) return "Paused";
  if (!props.info.enabled) return "Automatic retry off";
  if (passive.value) return "Waiting for check-in";
  if (props.info.mode === "retry") return "Retry scheduled";
  return props.info.mode === "online" ? "Online" : "Awaiting check";
});
const lastSeen = computed(() => {
  const value = props.info?.lastSeen || props.device.lastSeen;
  if (!value) return "Never recorded";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString([], {dateStyle:"medium", timeStyle:"medium"}) : "Unknown";
});
const next = computed(() => {
  if (unavailable.value || !props.info) return "Unavailable";
  if (checking.value) return "In progress";
  if (props.info.paused) return "When radio is free";
  if (!props.info.enabled) return "Manual only";
  if (passive.value) return "On wake";
  const due = props.info.nextRetry;
  if (!due) return "Not scheduled";
  const seconds = Math.ceil((due - props.now) / 1000);
  if (seconds <= 0) return "Due now";
  const clock = new Date(due).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
  return clock + " · " + Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
});
async function retry() {
  running.value = true;
  result.value = "";
  try {
    const { answered } = await devices.retryDevice(props.device);
    result.value = answered ? "Device responded." : "No response.";
  } catch (error) {
    result.value = error.message;
  } finally {
    expiresAt.value = props.now + 15000;
    running.value = false;
    emit("refresh");
  }
}
</script>

<template>
  <div v-if="compact" class="hub-recovery">
    <strong :class="{ 'radio-offline': /offline/i.test(compact) }">{{ checking ? "Checking…" : compact }}</strong>
    <div>Last seen · {{ lastSeen }}</div>
    <div>{{ passive && info?.enabled && !unavailable && !checking && !info.paused ? "Next retry on wake" : "Next retry · " + next }}</div>
    <button class="glass" :disabled="busy || unavailable || checking || !info?.canRetry" @click="retry">
      <HomeIcon name="refresh" />{{ checking ? "Checking…" : "Retry now" }}
    </button>
    <small role="status">{{ now < expiresAt ? result : passive ? "Wake the device before retrying." : "" }}</small>
  </div>
  <div v-else class="mt-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 px-4 py-3">
    <div class="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
      <dl class="grid w-full sm:flex-1 gap-3 sm:grid-cols-3 text-sm text-gray-800 dark:text-gray-100">
        <div>
          <dt class="text-xs text-gray-500 dark:text-gray-400 mb-1">Recovery</dt>
          <dd class="font-medium flex gap-2 items-center">
            <span class="w-2 h-2 shrink-0 rounded-full" :class="checking ? 'bg-sky-500 animate-pulse' :
              status === 'Online' ? 'bg-emerald-500' : unavailable ? 'bg-gray-400' : 'bg-amber-500'"></span>
            {{ status }}
          </dd>
        </div>
        <div>
          <dt class="text-xs text-gray-500 dark:text-gray-400 mb-1">Last seen</dt>
          <dd>{{ lastSeen }}</dd>
        </div>
        <div>
          <dt class="text-xs text-gray-500 dark:text-gray-400 mb-1">{{ info?.mode === 'online' && info.nextRetry ? "Next check" : "Next retry" }}</dt>
          <dd class="tabular-nums">{{ next }}</dd>
        </div>
      </dl>
      <BaseButton :disabled="busy || unavailable || checking || !info?.canRetry" @click="retry">
        {{ checking ? "Checking…" : "Retry now" }}
      </BaseButton>
    </div>
    <div v-if="passive || (result && now < expiresAt)" class="mt-2 text-xs text-gray-500 dark:text-gray-400">
      <span v-if="now < expiresAt" role="status">{{ result }}</span>
      <span v-if="passive"> {{ info.sleeping ? "Wake the device to enable retry." : "Wake the device just before retrying." }}</span>
    </div>
  </div>
</template>
