<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import QRCode from "qrcode";
import { apiFetch } from "../api.js";
import BaseButton from "../components/BaseButton.vue";
import CardBox from "../components/CardBox.vue";
import AppNotice from "../components/AppNotice.vue";
import PushAlerts from "../components/PushAlerts.vue";

const devices = ref([]);
const name = ref("");
const qr = ref(null);
const certificate = ref(null);
const busy = ref(false);
const ready = ref(false);
const error = ref("");
const notice = ref("");
const now = ref(Date.now());
const https = location.protocol === "https:";
const expiresIn = computed(() => {
  const seconds = Math.max(0, Math.ceil(((qr.value?.expires || 0) - now.value) / 1000));
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
});
const date = value => value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Unknown";
let poll, clock;
let revision = 0;

async function request(path = "", method = "GET", body) {
  const response = await apiFetch("/api/access" + path, {
    method, cache: "no-store",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  }, false);
  if (response.status === 401) throw new Error("Sign in to manage access.");
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to update access.");
  return data;
}

async function refresh() {
  const current = ++revision;
  try {
    const data = await request();
    if (revision !== current) return;
    if (qr.value && data.pending !== qr.value.key) {
      notice.value = data.devices.some(d => !devices.value.some(old => old.key === d.key))
        ? "Device signed in." : "This code is no longer active.";
      qr.value = null;
    }
    devices.value = data.devices.sort((a, b) => Number(b.current) - Number(a.current) || b.created - a.created);
    if (!ready.value) {
      request("/certificate").then(async info => {
        if (info) certificate.value = { ...info, image: await QRCode.toDataURL(info.url, { width: 240, margin: 4 }) };
      }).catch(() => {});
    }
    ready.value = true;
    error.value = "";
  } catch (err) {
    if (revision !== current) return;
    error.value = err.message;
    ready.value = false;
    devices.value = [];
    qr.value = null;
  }
}

async function run(action) {
  if (busy.value) return;
  busy.value = true;
  revision++;
  error.value = notice.value = "";
  try {
    await action();
    await refresh();
  } catch (err) { error.value = err.message; }
  finally { busy.value = false; }
}

function generate() {
  run(async () => {
    const { code, key, expires } = await request("/qr", "POST", { name: name.value });
    const image = await QRCode.toDataURL(location.origin + "/#login=" + code, { width: 288, margin: 4 });
    now.value = Date.now();
    qr.value = { image, key, expires };
    name.value = "";
  });
}

function cancel() {
  run(async () => {
    await request("/qr/" + qr.value.key, "DELETE");
    qr.value = null;
    notice.value = "Sign-in code cancelled.";
  });
}

function revoke(device) {
  const title = device.current ? "Sign out this browser" : "Revoke access for " + (device.name || device.client);
  if (!window.confirm(title + "? This ends the session and stops its linked push alerts.")) return;
  run(async () => {
    await request("/sessions/" + device.key, "DELETE");
    if (device.current) return window.location.replace("/signed-out");
    notice.value = "Access revoked.";
  });
}

onMounted(() => {
  if (!https) return;
  refresh();
  poll = setInterval(() => { if (!busy.value && !document.hidden) refresh(); }, 5000);
  clock = setInterval(() => {
    now.value = Date.now();
    if (qr.value && qr.value.expires <= now.value) {
      qr.value = null;
      notice.value = "Code expired. Generate a new one to sign in.";
    }
  }, 1000);
});
onUnmounted(() => { clearInterval(poll); clearInterval(clock); });
</script>

<template>
  <div class="max-w-4xl mx-auto space-y-5 text-gray-800 dark:text-gray-100">
    <header>
      <h1 class="text-2xl font-semibold">Settings</h1>
      <p class="text-sm mt-1 text-gray-500 dark:text-gray-400">Manage access to CORA and notifications on this browser.</p>
    </header>
    <AppNotice v-if="!https">Open CORA at the HTTPS address printed by your Ubuntu installer to manage sign-ins.</AppNotice>
    <AppNotice v-if="error" tone="error" role="alert">{{ error }}</AppNotice>
    <AppNotice v-if="notice" tone="success" role="status">{{ notice }}</AppNotice>
    <CardBox title="Sign in another device">
      <div class="flex flex-wrap items-center gap-5">
        <div class="flex-1 min-w-0 space-y-4">
          <p class="text-sm">Scan with a device on your home Wi-Fi that trusts the CORA certificate. Each sign-in grants full access for 30 days, including these settings.</p>
          <details v-if="certificate && !qr" class="text-sm">
            <summary class="cursor-pointer font-medium text-brand-600 dark:text-brand-400">Need the certificate on a new phone?</summary>
            <img :src="certificate.image" alt="Download the public CORA certificate" class="w-48 rounded-lg my-3">
            <p>Scan to download the public certificate over HTTP. Before trusting it, verify its SHA-256 fingerprint against this one.</p>
            <p class="font-mono text-xs break-all mt-2">{{ certificate.fingerprint }}</p>
          </details>
          <form v-if="!qr" class="space-y-3" @submit.prevent="generate">
            <label class="block text-sm">Device name (optional)
              <input v-model.trim="name" maxlength="60" placeholder="Kitchen tablet" :disabled="!ready || busy"
                class="block mt-1 w-full max-w-sm rounded-lg border border-gray-300 dark:border-gray-600 bg-transparent px-3 py-2">
            </label>
            <BaseButton type="submit" :disabled="busy || !ready">Generate login QR code</BaseButton>
            <p class="text-xs text-gray-500 dark:text-gray-400">Single use · Expires in 10 minutes · Replaces any unused code</p>
          </form>
          <div v-else class="space-y-3">
            <p class="font-medium">Scan to sign in · {{ expiresIn }} remaining</p>
            <BaseButton variant="ghost" :disabled="busy" @click="cancel">Cancel code</BaseButton>
          </div>
        </div>
        <img v-if="qr" :src="qr.image" alt="Single-use CORA sign-in code" class="w-60 max-w-full rounded-lg mx-auto">
      </div>
    </CardBox>
    <CardBox title="Signed-in devices">
      <p class="text-sm text-gray-500 dark:text-gray-400">Each entry is a browser session. Last active shows the most recent contact with CORA.</p>
      <p v-if="ready && !devices.length" class="mt-4 text-sm">No active browser sessions.</p>
      <div v-for="device in devices" :key="device.key"
        class="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-3">
        <div class="space-y-1 text-sm min-w-0">
          <div class="flex items-center flex-wrap gap-2">
            <strong class="break-all">{{ device.name || device.client }}</strong>
            <span v-if="device.current" class="text-xs rounded-full bg-emerald-100 text-emerald-800 px-2 py-1">This device</span>
          </div>
          <p v-if="device.name">{{ device.client }}</p>
          <p>Last active {{ date(device.lastSeen) }}</p>
          <p class="text-xs text-gray-500 dark:text-gray-400">Signed in {{ date(device.created) }} · Expires {{ date(device.expires) }}</p>
        </div>
        <BaseButton :variant="device.current ? 'ghost' : 'danger'" :disabled="busy" @click="revoke(device)">
          {{ device.current ? "Sign out" : "Revoke access" }}
        </BaseButton>
      </div>
    </CardBox>
    <PushAlerts />
  </div>
</template>
