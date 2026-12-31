<script setup>
import { onMounted, ref } from "vue";
import BaseButton from "./BaseButton.vue";
import { apiFetch } from "../api.js";

const busy = ref(false);
const enabled = ref(false);
const message = ref("");
const receipt = ref("");
async function readReceipt() {
  if (!("caches" in window)) return;
  const response = await caches.match("/last-push-test", { cacheName: "cora-push-tests" });
  if (!response) return;
  const { time, background } = await response.json();
  receipt.value = "Last test received " + new Date(time).toLocaleString() + (background ? " with CORA closed." : ".");
}
const error = ref("");
const unavailable = !window.isSecureContext
  ? "Open CORA over HTTPS or on localhost to enable push."
  : !("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)
    ? "Push is unavailable here. Open CORA in a browser that supports Web Push."
    : "";

async function request(action, sub) {
  const response = await apiFetch("/api/push/" + action, sub ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub),
  } : {}, false);
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 400 && sub) {
      const provider = new URL(sub.endpoint).hostname;
      throw new Error("CORA could not register notifications from " + provider + ". Try another browser.");
    }
    if (response.status === 404) enabled.value = false;
    throw new Error(data.error || "Unable to update push settings.");
  }
  return data;
}

async function update(action) {
  if (busy.value || unavailable) return;
  busy.value = true;
  error.value = message.value = "";
  try {
    if (action === "enable" && await Notification.requestPermission() !== "granted") {
      throw new Error("Allow notifications for CORA in your browser’s site settings, then try again.");
    }
    const registration = await navigator.serviceWorker.getRegistration("/");
    let sub = await registration?.pushManager.getSubscription();
    if (action === "disable") {
      if (sub) {
        await request("unsubscribe", sub);
        await sub.unsubscribe();
      }
      enabled.value = false;
      return;
    }
    if (action === "test") {
      if (!sub) {
        enabled.value = false;
        throw new Error("Enable push again on this browser.");
      }
      await request("test", sub);
      message.value = "Test sent. Check your system notifications.";
      setTimeout(readReceipt, 3000);
      return;
    }
    if (action === "enable") {
      const { publicKey } = await request("key");
      await navigator.serviceWorker.register("/push-sw.js");
      const ready = await navigator.serviceWorker.ready;
      const key = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
      const old = new Uint8Array(sub?.options.applicationServerKey);
      if (sub && !key.every((byte, i) => old[i] === byte)) {
        await sub.unsubscribe();
        sub = null;
      }
      sub ??= await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      enabled.value = (await request("subscribe", sub)).enabled;
    } else {
      enabled.value = Boolean(sub && Notification.permission === "granted" && (await request("status", sub)).enabled);
      if (Notification.permission === "denied") error.value = "Notifications are blocked in your site settings.";
    }
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = false;
  }
}
onMounted(() => {
  update("status");
  readReceipt();
});
</script>

<template>
  <section class="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-5 flex flex-wrap items-center justify-between gap-3">
    <div>
      <h2 class="font-semibold">Device push alerts <span v-if="enabled" class="text-emerald-600 dark:text-emerald-400">· On</span></h2>
      <p class="text-sm text-gray-600 dark:text-gray-300">Get notified when Zigbee or Z-Wave devices go offline or reconnect, even with CORA closed.</p>
      <p role="status" class="text-sm mt-1" :class="error && 'text-red-600 dark:text-red-400'">{{ unavailable || error || message }}</p>
      <p v-if="receipt" class="text-sm">{{ receipt }}</p>
    </div>
    <div v-if="!unavailable" class="flex gap-2">
      <BaseButton v-if="enabled" :disabled="busy" @click="update('test')">Send test</BaseButton>
      <BaseButton :variant="enabled ? 'ghost' : 'primary'" :disabled="busy" @click="update(enabled ? 'disable' : 'enable')">
        {{ enabled ? "Disable push" : "Enable push" }}
      </BaseButton>
    </div>
  </section>
</template>
