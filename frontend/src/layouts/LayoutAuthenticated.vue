<script setup>
import { computed, onMounted } from "vue";
import { useRoute } from "vue-router";
import NavBar from "../components/NavBar.vue";
import AsideMenu from "../components/AsideMenu.vue";
import NoticeStack from "../components/NoticeStack.vue";
import { useDevicesStore } from "../stores/devices.js";

const devices = useDevicesStore();
const route = useRoute();

// Immersive routes (the wall-panel Home screen) hide the nav chrome and
// hand the whole viewport to the view.
const immersive = computed(() => Boolean(route.meta?.immersive));

onMounted(() => {
  devices.fetchAll().catch(() => {});
  devices.connectSocket();
});
</script>

<template>
  <div class="flex flex-col" :class="immersive ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'">
    <NoticeStack />
    <NavBar v-if="!immersive" />
    <div class="flex flex-col md:flex-row flex-1 min-h-0 min-w-0">
      <AsideMenu v-if="!immersive" />
      <main class="flex-1 min-h-0 min-w-0" :class="immersive ? 'overflow-hidden' : 'p-2 sm:p-6 overflow-y-auto'">
        <slot />
      </main>
    </div>
  </div>
</template>
