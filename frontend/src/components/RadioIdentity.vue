<script setup>
import { computed } from "vue";

const props = defineProps({ device: { type: Object, required: true } });
const product = computed(() => {
  const d = props.device;
  const label = d.description || d.model || d.discoveredName;
  if (!label) return d.name || d.id;
  return d.manufacturer && !label.toLowerCase().includes(d.manufacturer.toLowerCase())
    ? d.manufacturer + " " + label : label;
});
const status = computed(() => {
  const value = props.device.availability || props.device.status;
  return { stale: "Waiting for check-in", dead: "Offline", offline: "Offline", online: "Online",
    asleep: "Sleeping", alive: "Online" }[value?.toLowerCase()] || value;
});
</script>

<template>
  <p class="font-semibold text-gray-800 dark:text-gray-100 break-words">
    {{ device.alias || product }}
    <span v-if="status" class="ml-1 text-xs font-medium"
      :class="status === 'Offline' ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'">· {{ status }}</span>
  </p>
  <p v-if="device.alias && device.alias !== product" class="text-sm text-gray-600 dark:text-gray-300 break-words">
    {{ product }}
  </p>
  <p v-if="device.model && !product.includes(device.model)" class="text-xs text-gray-500 dark:text-gray-400">Model {{ device.model }}</p>
</template>
