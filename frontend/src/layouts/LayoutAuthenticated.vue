<script setup>
import { onMounted } from "vue";
import NavBar from "../components/NavBar.vue";
import AsideMenu from "../components/AsideMenu.vue";
import NoticeStack from "../components/NoticeStack.vue";
import { useDevicesStore } from "../stores/devices.js";

const devices = useDevicesStore();

onMounted(() => {
  devices.fetchAll().catch(() => {});
  devices.connectSocket();
});
</script>

<template>
  <div class="min-h-screen flex flex-col">
    <NoticeStack />
    <NavBar />
    <div class="flex flex-1 min-h-0">
      <AsideMenu />
      <main class="flex-1 p-6 overflow-y-auto">
        <slot />
      </main>
    </div>
  </div>
</template>
