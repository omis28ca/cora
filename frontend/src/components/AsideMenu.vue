<script setup>
import menuAside from "../menuAside.js";
</script>

<template>
  <aside
    class="w-full md:w-56 shrink-0 border-b md:border-r md:border-b-0 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-1 md:p-3"
  >
    <ul class="flex justify-around md:block md:space-y-1">
      <li v-for="item in menuAside" :key="item.to">
        <router-link
          :to="item.to"
          :aria-label="item.label" :title="item.label"
          class="flex flex-col md:flex-row items-center gap-1 md:gap-3 px-1 md:px-3 py-2 rounded-lg text-xs md:text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-brand-50 dark:hover:bg-gray-700 hover:text-brand-700 dark:hover:text-white transition-colors"
          active-class=""
          exact-active-class="bg-brand-50 dark:bg-gray-700 text-brand-700 dark:text-white"
        >
          <span class="text-base">{{ item.icon }}</span>
          <span class="hidden min-[400px]:block">{{ item.label }}</span>
        </router-link>
      </li>
    </ul>
  </aside>
</template>
