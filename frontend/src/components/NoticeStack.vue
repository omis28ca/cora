<script setup>
import AppNotice from "./AppNotice.vue";
import { useNoticeCenter } from "../composables/useNotice.js";

const { notices, remove } = useNoticeCenter();
</script>

<template>
  <div aria-live="polite" aria-relevant="additions" class="fixed top-4 right-4 z-50 w-[calc(100%-2rem)] max-w-sm space-y-2 pointer-events-none">
    <div
      v-for="notice in notices"
      :key="notice.id"
      class="pointer-events-auto shadow-lg rounded-lg"
    >
      <AppNotice :tone="notice.tone">
        <div class="flex items-start justify-between gap-3">
          <span>{{ notice.message }}</span>
          <button
            type="button"
            class="text-xs opacity-70 hover:opacity-100"
            @click="remove(notice.id)"
          >
            Close
          </button>
        </div>
      </AppNotice>
    </div>
  </div>
</template>

