<script setup>
import menuAside from "../menuAside.js";
</script>

<template>
  <aside
    class="w-56 shrink-0 border-r border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3"
  >
    <ul class="space-y-1">
      <li v-for="item in menuAside" :key="item.to">
        <router-link
          :to="item.to"
          class="flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-brand-50 dark:hover:bg-gray-700 hover:text-brand-700 dark:hover:text-white transition-colors"
          active-class=""
          exact-active-class="bg-brand-50 dark:bg-gray-700 text-brand-700 dark:text-white"
        >
          <span class="text-base">{{ item.icon }}</span>
          <span>{{ item.label }}</span>
        </router-link>
      </li>
    </ul>
  </aside>
</template>
