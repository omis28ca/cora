<script setup>
defineProps({
  variant: { type: String, default: "primary" }, // primary | ghost | danger
});
</script>

<template>
  <button
    class="text-sm font-medium px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
    :class="{
      'bg-brand-500 hover:bg-brand-600 text-white': variant === 'primary',
      'bg-transparent hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300':
        variant === 'ghost',
      'bg-red-500 hover:bg-red-600 text-white': variant === 'danger',
    }"
  >
    <slot />
  </button>
</template>
