<script setup>
defineProps({
  title: { type: String, default: "" },
});
</script>

<template>
  <div
    class="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-5"
  >
    <h2
      v-if="title"
      class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-4"
    >
      {{ title }}
    </h2>
    <slot />
  </div>
</template>
