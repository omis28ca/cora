<script setup>
import { computed } from "vue";

const props = defineProps({
  tone: {
    type: String,
    default: "info",
  },
});

const toneClass = computed(() => {
  if (props.tone === "success") {
    return "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300";
  }
  if (props.tone === "error") {
    return "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300";
  }
  return "bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-300";
});
</script>

<template>
  <div class="rounded-lg p-3 text-sm" :class="toneClass">
    <slot />
  </div>
</template>

