<script setup>
import { computed } from "vue";
import { useDarkModeStore } from "../stores/darkMode.js";
import { useDevicesStore } from "../stores/devices.js";

const darkMode = useDarkModeStore();
const devices = useDevicesStore();
const healthy = computed(
  () => devices.connected && Object.values(devices.controllers).some((controller) => controller.status === "ready")
);
</script>

<template>
  <nav
    class="flex items-center justify-between h-14 px-2 sm:px-4 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800"
  >
    <div class="flex items-center gap-2">
      <span class="text-xl">🏡</span>
      <span class="font-semibold text-gray-800 dark:text-gray-100">smarthome</span>
    </div>

    <div class="flex items-center gap-4">
      <span class="hidden sm:flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400">
        <span
          class="w-2 h-2 rounded-full"
          :class="healthy ? 'bg-brand-500' : 'bg-gray-400'"
        />
        {{ devices.connected ? `Zigbee ${devices.controllers.zigbee.status} · Z-Wave ${devices.controllers.zwave.status}` : "Connecting…" }}
      </span>

      <button
        class="text-sm px-2 py-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300"
        @click="darkMode.toggle()"
      >
        {{ darkMode.isEnabled ? "☀️ Light" : "🌙 Dark" }}
      </button>
    </div>
  </nav>
</template>
