<script setup>
import { computed, ref } from "vue";
import { useDevicesStore } from "../stores/devices.js";
import CardBox from "../components/CardBox.vue";
import DeviceRecovery from "../components/DeviceRecovery.vue";
import RadioIdentity from "../components/RadioIdentity.vue";
import { useRecovery } from "../composables/useRecovery.js";
import BaseButton from "../components/BaseButton.vue";
import AppNotice from "../components/AppNotice.vue";
import { useNotice } from "../composables/useNotice.js";

const devices = useDevicesStore();
const zwaveGroups = computed(() => {
  const ownNode = devices.controllers.zwave.ownNodeId;
  const controller = devices.zwave.find(device => ownNode != null && String(device.radioId) === String(ownNode));
  const paired = devices.zwave.filter(device => device !== controller);
  return [
    { title: "Paired Z-Wave devices", items: paired, controller: false },
    ...(controller ? [{ title: "USB controller details", items: [controller], controller: true }] : []),
  ];
});
const { recovery, now, refresh } = useRecovery();
const busy = ref(null);
const { show: showNotice } = useNotice();
const pin = ref("");
const subscribeTopic = ref("");
const publishTopic = ref("");
const publishPayload = ref("{}");
const matterCommissionMode = ref("pairingCode");
const matterSetupInput = ref("");
const matterPairingCode = ref("");
const matterPasscode = ref("");
const matterDiscriminator = ref("");
const matterNodeId = ref("");
const matterTimeoutSeconds = ref(120);
const aliasDrafts = ref({});
const editingAlias = ref({});
const mqttQuickPresets = [
  {
    key: "presence",
    label: "Presence",
    subscribe: "home/presence/#",
    publish: "home/presence/test",
    payload: JSON.stringify({ source: "cora", online: true }),
  },
  {
    key: "switch",
    label: "Switch",
    subscribe: "home/+/switch",
    publish: "home/lab/switch",
    payload: JSON.stringify({ state: "ON" }),
  },
  {
    key: "sensor",
    label: "Sensor",
    subscribe: "home/+/sensor/#",
    publish: "home/lab/sensor/temperature",
    payload: JSON.stringify({ value: 21.5, unit: "C" }),
  },
];

async function run(key, action, successMessage = "") {
  busy.value = key;
  try {
    await action();
    if (successMessage) showNotice(successMessage, "success");
  } catch {
    // The store exposes the server message in devices.error.
  } finally {
    busy.value = null;
  }
}

function toggleZigbee(device) {
  const isOn = device.state.state === "ON";
  run(`zigbee-command-${device.id}`, () =>
    devices.sendZigbeeCommand(device.id, { state: isOn ? "OFF" : "ON" })
  );
}

function removeZigbee(device) {
  if (!window.confirm(`Remove ${device.name} from the Zigbee network?`)) return;
  run(`zigbee-remove-${device.id}`, () => devices.removeZigbee(device.id));
}

function beginAliasEdit(device) {
  aliasDrafts.value = { ...aliasDrafts.value, [device.id]: device.alias || "" };
  editingAlias.value = { ...editingAlias.value, [device.id]: true };
}

function cancelAliasEdit(deviceId) {
  const nextEditing = { ...editingAlias.value };
  const nextDrafts = { ...aliasDrafts.value };
  delete nextEditing[deviceId];
  delete nextDrafts[deviceId];
  editingAlias.value = nextEditing;
  aliasDrafts.value = nextDrafts;
}

async function saveAlias(device) {
  const normalized = String(aliasDrafts.value[device.id] || "").trim();
  await run(
    `alias-${device.id}`,
    () => devices.setDeviceAlias(device.id, normalized || null),
    normalized ? "Alias saved" : "Alias cleared"
  );
  cancelAliasEdit(device.id);
}

function handleAliasKeydown(event, device) {
  if (event.key === "Enter") {
    event.preventDefault();
    if (!busy.value) void saveAlias(device);
  }
  if (event.key === "Escape") {
    event.preventDefault();
    if (!busy.value) cancelAliasEdit(device.id);
  }
}

function setZwaveValue(device, entry) {
  let value;
  if (entry.metadata.type === "boolean") {
    value = !entry.value;
  } else {
    const input = window.prompt(`Set ${entry.metadata.label || entry.propertyName || entry.valueId.property}`, entry.value);
    if (input == null) return;
    value = entry.metadata.type === "number" ? Number(input) : input;
    if (entry.metadata.type === "number" && Number.isNaN(value)) return;
  }
  run(`zwave-value-${device.id}-${entry.key}`, () =>
    devices.sendZwaveCommand(device.id, entry.valueId, value)
  );
}

function sendProtocolCommand(device, protocol) {
  const input = window.prompt(`Send ${protocol.toUpperCase()} payload to ${device.id}`, JSON.stringify(device.state || {}, null, 0));
  if (input == null) return;
  let payload;
  try {
    payload = JSON.parse(input);
  } catch {
    showNotice("Payload must be valid JSON", "error");
    return;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    showNotice("Payload must be a JSON object", "error");
    return;
  }
  const sender = protocol === "matter" ? devices.sendMatterCommand : devices.sendBleCommand;
  run(`${protocol}-command-${device.id}`, () => sender(device.id, payload), `${protocol.toUpperCase()} command sent`);
}

function discoverMatter() {
  run("matter-discover", () => devices.discoverMatter(20), "Matter discovery finished");
}

function refreshMatterNodes() {
  run("matter-refresh", () => devices.listMatterNodes(), "Matter nodes refreshed");
}

function commissionMatter() {
  const body = {
    timeoutSeconds: Number(matterTimeoutSeconds.value) || 120,
  };
  if (matterNodeId.value.trim()) body.id = matterNodeId.value.trim();

  if (matterCommissionMode.value === "pairingCode") {
    if (!matterPairingCode.value.trim()) {
      showNotice("Pairing code is required", "error");
      return;
    }
    body.pairingCode = matterPairingCode.value.trim();
  } else {
    const passcode = Number(matterPasscode.value);
    if (!Number.isInteger(passcode) || passcode <= 0) {
      showNotice("Passcode must be a positive integer", "error");
      return;
    }
    body.passcode = passcode;
    if (matterDiscriminator.value !== "") {
      const discriminator = Number(matterDiscriminator.value);
      if (!Number.isInteger(discriminator) || discriminator < 0) {
        showNotice("Discriminator must be a non-negative integer", "error");
        return;
      }
      body.discriminator = discriminator;
    }
  }

  run("matter-commission", () => devices.commissionMatter(body), "Matter commissioning started");
}

function parseMatterSetupCode() {
  const source = String(matterSetupInput.value || "").trim();
  if (!source) {
    showNotice("Paste a Matter setup code first", "error");
    return;
  }

  const qrMatch = source.match(/MT:[A-Z0-9\-\.:%]+/i);
  if (qrMatch) {
    matterCommissionMode.value = "pairingCode";
    matterPairingCode.value = qrMatch[0].toUpperCase();
    showNotice("Matter QR/manual pairing code detected", "success");
    return;
  }

  if (/^\d{8,21}$/.test(source)) {
    matterCommissionMode.value = "pairingCode";
    matterPairingCode.value = source;
    showNotice("Matter numeric pairing code detected", "success");
    return;
  }

  const passDiscMatch = source.match(/^(\d{8})[\s,\/-]+(\d{1,4})$/);
  if (passDiscMatch) {
    matterCommissionMode.value = "passcode";
    matterPasscode.value = passDiscMatch[1];
    matterDiscriminator.value = passDiscMatch[2];
    showNotice("Passcode and discriminator detected", "success");
    return;
  }

  const passcodeMatch = source.match(/passcode\s*[:=]\s*(\d{8})/i);
  const discriminatorMatch = source.match(/discriminator\s*[:=]\s*(\d{1,4})/i);
  if (passcodeMatch) {
    matterCommissionMode.value = "passcode";
    matterPasscode.value = passcodeMatch[1];
    if (discriminatorMatch) matterDiscriminator.value = discriminatorMatch[1];
    showNotice("Passcode fields detected", "success");
    return;
  }

  showNotice("Could not parse setup code. Use manual fields.", "error");
}

function handleMatterSetupPaste() {
  // Delay parse until paste text is committed into v-model.
  setTimeout(() => {
    parseMatterSetupCode();
  }, 0);
}

function removeMatter(device) {
  if (!window.confirm(`Decommission ${device.name} (${device.id})?`)) return;
  run(`matter-remove-${device.id}`, () => devices.removeMatter(device.id, true), "Matter device removed");
}

function cleanupVirtual(protocol) {
  const input = window.prompt(`Remove virtual ${protocol.toUpperCase()} devices older than how many hours?`, "24");
  if (input == null) return;
  const hours = Number(input);
  if (!Number.isFinite(hours) || hours < 0) {
    showNotice("Enter a valid non-negative number of hours", "error");
    return;
  }
  const olderThanSeconds = Math.round(hours * 3600);
  run(
    `${protocol}-cleanup`,
    async () => {
      const result = await devices.cleanupVirtual(protocol, olderThanSeconds, false);
      showNotice(`Removed ${result.count} ${protocol.toUpperCase()} virtual device(s)`, "success");
    }
  );
}

function formatTimestamp(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString();
}

function isSettable(entry) {
  return entry.metadata.writeable && ["boolean", "number", "string"].includes(entry.metadata.type);
}

function respondToPrompt(accept) {
  const prompt = devices.controllers.zwave.prompt;
  const body = { promptId: prompt.id, accept };
  if (accept && prompt.type === "validate-dsk") body.pin = pin.value;
  if (accept && prompt.type === "grant-security-classes") {
    body.securityClasses = prompt.securityClasses;
    body.clientSideAuth = false;
  }
  run("zwave-prompt", async () => {
    await devices.respondToZwavePrompt(body);
    pin.value = "";
  });
}

function parseMqttPayload(value) {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function subscribeToTopic() {
  if (!subscribeTopic.value.trim()) return;
  run("mqtt-subscribe", () => devices.subscribeMqtt(subscribeTopic.value.trim(), 0), "MQTT subscription added");
}

function unsubscribeFromTopic(topic) {
  run(`mqtt-unsubscribe-${topic}`, () => devices.unsubscribeMqtt(topic), "MQTT subscription removed");
}

function publishToTopic() {
  if (!publishTopic.value.trim()) return;
  run("mqtt-publish", () =>
    devices.publishMqtt(publishTopic.value.trim(), parseMqttPayload(publishPayload.value), { qos: 0, retain: false })
  , "MQTT message published");
}

function applyMqttPreset(preset) {
  subscribeTopic.value = preset.subscribe;
  publishTopic.value = preset.publish;
  publishPayload.value = preset.payload;
}

function subscribePreset(preset) {
  applyMqttPreset(preset);
  run(`mqtt-subscribe-${preset.key}`, () => devices.subscribeMqtt(preset.subscribe, 0), "MQTT preset subscribed");
}

function publishPreset(preset) {
  applyMqttPreset(preset);
  run(`mqtt-publish-${preset.key}`, () =>
    devices.publishMqtt(preset.publish, parseMqttPayload(preset.payload), { qos: 0, retain: false })
  , "MQTT preset published");
}
</script>

<template>
  <div class="space-y-6">
    <div>
      <h1 class="text-2xl font-semibold text-gray-800 dark:text-gray-100">Devices &amp; connections</h1>
      <p class="text-sm text-gray-600 dark:text-gray-300 mt-1">Pair new devices, check which ones are online and retry a lost connection. Each network lists its USB adapter separately from the devices it manages.</p>
      <nav aria-label="Device sections" class="flex flex-wrap gap-2 mt-3 text-sm">
        <a v-for="section in [
          ['zigbee', 'Zigbee', devices.zigbee.length], ['zwave', 'Z-Wave', zwaveGroups[0].items.length],
          ['mqtt', 'MQTT messages'], ['matter', 'Matter', devices.matter.length], ['ble', 'Bluetooth LE', devices.ble.length]
        ]" :key="section[0]" :href="'#' + section[0]"
          class="rounded-lg border border-gray-200 dark:border-gray-600 px-3 py-1.5 text-gray-700 dark:text-gray-200 hover:underline">
          {{ section[1] }}<span v-if="section.length > 2"> ({{ section[2] }})</span>
        </a>
      </nav>
    </div>

    <AppNotice v-if="devices.error" tone="error">
      {{ devices.error }}
    </AppNotice>

    <CardBox id="zigbee" title="Zigbee">
      <p class="text-sm text-gray-600 dark:text-gray-300 mb-3">The coordinator is the USB adapter that connects Zigbee devices to CORA. Select Permit join, then put your new device in pairing mode.</p>
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div class="text-sm">
          <span class="font-medium text-gray-700 dark:text-gray-200">USB coordinator · {{ devices.controllers.zigbee.status }}</span>
          <span class="text-gray-400 ml-2">{{ devices.controllers.zigbee.port }}</span>
          <span v-if="devices.controllers.zigbee.error" class="text-red-500 ml-2">{{ devices.controllers.zigbee.error }}</span>
        </div>
        <div class="flex flex-wrap gap-2">
          <BaseButton :disabled="busy || devices.controllers.zigbee.status !== 'ready'" @click="run('permit-join', () => devices.permitZigbeeJoin(180))">
            {{ devices.controllers.zigbee.permitJoin ? "Joining enabled" : "Permit join (3 min)" }}
          </BaseButton>
          <BaseButton v-if="devices.controllers.zigbee.permitJoin" variant="ghost" :disabled="busy" @click="run('stop-join', () => devices.permitZigbeeJoin(0))">Stop joining</BaseButton>
          <BaseButton variant="ghost" :disabled="busy || devices.controllers.zigbee.status !== 'ready'" @click="run('zigbee-backup', () => devices.backup('zigbee'))">Backup</BaseButton>
        </div>
      </div>
      <h3 class="text-sm font-semibold text-gray-600 dark:text-gray-300 border-t dark:border-gray-700 pt-3">Paired Zigbee devices ({{ devices.zigbee.length }})</h3>
      <div v-if="devices.zigbee.length === 0" class="text-sm text-gray-400">
        No Zigbee devices paired yet.
      </div>
      <ul v-else class="divide-y divide-gray-100 dark:divide-gray-700">
        <li
          v-for="device in devices.zigbee"
          :key="device.id"
          class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3"
        >
          <div class="min-w-0">
            <RadioIdentity :device="device" />
            <p class="text-xs text-gray-400 font-mono break-all">{{ device.radioId }}</p>
            <div v-if="editingAlias[device.id]" class="mt-2 flex flex-wrap items-center gap-2">
              <input
                v-model="aliasDrafts[device.id]"
                placeholder="Alias"
                class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-2 py-1 text-xs"
                @keydown="handleAliasKeydown($event, device)"
              />
              <BaseButton variant="ghost" :disabled="busy" @click="saveAlias(device)">Save</BaseButton>
              <BaseButton variant="ghost" :disabled="busy" @click="cancelAliasEdit(device.id)">Cancel</BaseButton>
            </div>
            <p class="text-xs text-gray-400 mt-1">Device interview · {{ device.interviewStatus }}</p>
            <p v-if="Object.keys(device.state || {}).length" class="text-xs text-gray-500 dark:text-gray-400 font-mono break-all mt-1">{{ JSON.stringify(device.state) }}</p>
          </div>
          <div class="flex flex-wrap justify-end gap-2">
            <BaseButton v-if="device.state && 'state' in device.state" variant="ghost" :disabled="busy" @click="toggleZigbee(device)">
              {{ device.state.state === "ON" ? "Turn off" : "Turn on" }}
            </BaseButton>
            <BaseButton v-if="!editingAlias[device.id]" variant="ghost" :disabled="busy" @click="beginAliasEdit(device)">Alias</BaseButton>
            <BaseButton variant="ghost" :disabled="busy" @click="run(`zigbee-interview-${device.id}`, () => devices.interviewZigbee(device.id))">Interview</BaseButton>
            <BaseButton variant="danger" :disabled="busy" @click="removeZigbee(device)">Remove</BaseButton>
          </div>
          <DeviceRecovery class="w-full" :device="device" :info="recovery?.[device.id]" :loading="!recovery"
            :now="now" :busy="!!busy" @refresh="refresh" />
        </li>
      </ul>
    </CardBox>

    <CardBox id="zwave" title="Z-Wave">
      <p class="text-sm text-gray-600 dark:text-gray-300 mb-3">The USB controller manages your Z-Wave network. Select Include to pair a device or Exclude to remove one.</p>
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div class="text-sm">
          <span class="font-medium text-gray-700 dark:text-gray-200">USB controller · {{ devices.controllers.zwave.status }}</span>
          <span class="text-gray-400 ml-2">{{ devices.controllers.zwave.port }}</span>
          <span v-if="devices.controllers.zwave.error" class="text-red-500 ml-2">{{ devices.controllers.zwave.error }}</span>
        </div>
        <div class="flex flex-wrap gap-2">
          <BaseButton :disabled="busy || devices.controllers.zwave.status !== 'ready'" @click="run('zwave-include', () => devices.beginZwaveInclusion())">Include</BaseButton>
          <BaseButton variant="ghost" :disabled="busy || devices.controllers.zwave.status !== 'ready'" @click="run('zwave-exclude', () => devices.beginZwaveExclusion())">Exclude</BaseButton>
          <BaseButton v-if="['inclusion', 'exclusion'].includes(devices.controllers.zwave.operation)" variant="ghost" :disabled="busy" @click="run('zwave-stop', () => devices.stopZwaveOperation())">Stop {{ devices.controllers.zwave.operation }}</BaseButton>
          <BaseButton variant="ghost" :disabled="busy || devices.controllers.zwave.status !== 'ready'" @click="run('zwave-backup', () => devices.backup('zwave'))">NVM backup</BaseButton>
        </div>
      </div>

      <div v-if="devices.controllers.zwave.prompt" class="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 p-4 mb-4 text-sm">
        <template v-if="devices.controllers.zwave.prompt.type === 'grant-security-classes'">
          <p class="font-medium">Approve requested S2 security classes?</p>
          <p class="text-gray-500 mt-1 font-mono">{{ devices.controllers.zwave.prompt.securityClasses.join(", ") }}</p>
        </template>
        <template v-else>
          <p class="font-medium">Confirm the device DSK and enter its five-digit PIN</p>
          <p class="text-gray-500 mt-1 font-mono">{{ devices.controllers.zwave.prompt.dsk }}</p>
          <input v-model="pin" maxlength="5" pattern="[0-9]{5}" placeholder="12345" class="mt-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2" />
        </template>
        <div class="flex gap-2 mt-3">
          <BaseButton :disabled="busy || (devices.controllers.zwave.prompt.type === 'validate-dsk' && !/^\d{5}$/.test(pin))" @click="respondToPrompt(true)">Approve</BaseButton>
          <BaseButton variant="danger" :disabled="busy" @click="respondToPrompt(false)">Reject</BaseButton>
        </div>
      </div>

      <section v-for="group in zwaveGroups" :key="group.title" class="border-t dark:border-gray-700 pt-3">
        <h3 class="text-sm font-semibold text-gray-600 dark:text-gray-300">{{ group.title }}<span v-if="!group.controller"> ({{ group.items.length }})</span></h3>
        <p v-if="!group.items.length" class="text-sm text-gray-400 mb-3">No Z-Wave devices paired yet.</p>
        <ul v-else class="divide-y divide-gray-100 dark:divide-gray-700">
        <li v-for="device in group.items" :key="device.id" class="py-4">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div>
              <RadioIdentity :device="device" />
              <p class="text-xs text-gray-400">Node {{ device.radioId }} · Device interview · {{ device.interviewStatus }}</p>
              <div v-if="editingAlias[device.id]" class="mt-2 flex flex-wrap items-center gap-2">
                <input
                  v-model="aliasDrafts[device.id]"
                  placeholder="Alias"
                  class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-2 py-1 text-xs"
                  @keydown="handleAliasKeydown($event, device)"
                />
                <BaseButton variant="ghost" :disabled="busy" @click="saveAlias(device)">Save</BaseButton>
                <BaseButton variant="ghost" :disabled="busy" @click="cancelAliasEdit(device.id)">Cancel</BaseButton>
              </div>
            </div>
            <div class="flex flex-wrap gap-2">
              <BaseButton v-if="!editingAlias[device.id]" variant="ghost" :disabled="busy" @click="beginAliasEdit(device)">Alias</BaseButton>
              <BaseButton variant="ghost" :disabled="busy" @click="run(`zwave-interview-${device.id}`, () => devices.interviewZwave(device.id))">Interview</BaseButton>
              <BaseButton variant="ghost" :disabled="busy" @click="run(`zwave-routes-${device.id}`, () => devices.rebuildZwaveRoutes(device.id))">Rebuild routes</BaseButton>
            </div>
          </div>
          <DeviceRecovery v-if="!group.controller"
            :device="device" :info="recovery?.[device.id]" :loading="!recovery"
            :now="now" :busy="!!busy" @refresh="refresh" />
          <div class="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-2">
            <div v-for="entry in Object.values(device.values || {})" :key="entry.key" class="flex items-center justify-between gap-3 rounded border border-gray-100 dark:border-gray-700 p-2">
              <div class="min-w-0">
                <p class="text-xs text-gray-500 truncate">{{ entry.metadata.label || entry.propertyName || entry.valueId.property }}</p>
                <p class="font-mono text-xs text-gray-700 dark:text-gray-200 break-all">{{ JSON.stringify(entry.value) }} <span v-if="entry.metadata.unit">{{ entry.metadata.unit }}</span></p>
              </div>
              <BaseButton v-if="isSettable(entry)" variant="ghost" :disabled="busy" @click="setZwaveValue(device, entry)">Set</BaseButton>
            </div>
          </div>
        </li>
        </ul>
      </section>
    </CardBox>

    <CardBox id="mqtt" title="MQTT messages">
      <p class="text-sm text-gray-600 dark:text-gray-300 mb-3">MQTT lets other systems share updates with CORA. Subscribe to a topic to receive messages or publish a message to send one.</p>
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div class="text-sm">
          <span class="font-medium text-gray-700 dark:text-gray-200">{{ devices.controllers.mqtt?.status || "stopped" }}</span>
          <span class="text-gray-400 ml-2 font-mono">{{ devices.controllers.mqtt?.url }}</span>
          <span v-if="devices.controllers.mqtt?.error" class="text-red-500 ml-2">{{ devices.controllers.mqtt.error }}</span>
        </div>
      </div>

      <div class="mb-4">
        <p class="text-xs uppercase tracking-wide text-gray-400 mb-2">Quick presets</p>
        <div class="flex flex-wrap gap-2">
          <div
            v-for="preset in mqttQuickPresets"
            :key="preset.key"
            class="flex items-center gap-1 rounded border border-gray-200 dark:border-gray-700 p-1"
          >
            <BaseButton
              variant="ghost"
              :disabled="busy || devices.controllers.mqtt?.status !== 'ready'"
              @click="subscribePreset(preset)"
            >
              {{ preset.label }} sub
            </BaseButton>
            <BaseButton
              variant="ghost"
              :disabled="busy || devices.controllers.mqtt?.status !== 'ready'"
              @click="publishPreset(preset)"
            >
              {{ preset.label }} pub
            </BaseButton>
            <BaseButton variant="ghost" :disabled="busy" @click="applyMqttPreset(preset)">Use</BaseButton>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-2 mb-3">
        <input
          v-model="subscribeTopic"
          placeholder="Subscribe topic, e.g. home/#"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 font-mono text-xs"
        />
        <BaseButton :disabled="busy || devices.controllers.mqtt?.status !== 'ready'" @click="subscribeToTopic">Subscribe</BaseButton>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-2 mb-4">
        <input
          v-model="publishTopic"
          placeholder="Publish topic"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 font-mono text-xs"
        />
        <input
          v-model="publishPayload"
          placeholder='Payload, e.g. {"state":"ON"} or plain text'
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 font-mono text-xs"
        />
        <BaseButton :disabled="busy || devices.controllers.mqtt?.status !== 'ready'" @click="publishToTopic">Publish</BaseButton>
      </div>

      <div class="mb-4">
        <p class="text-xs uppercase tracking-wide text-gray-400 mb-2">Subscriptions</p>
        <div v-if="!devices.controllers.mqtt?.subscriptions?.length" class="text-sm text-gray-400">No active subscriptions.</div>
        <ul v-else class="space-y-2">
          <li v-for="subscription in devices.controllers.mqtt.subscriptions" :key="subscription.topic" class="flex items-center justify-between gap-2 text-sm">
            <span class="font-mono text-xs text-gray-600 dark:text-gray-300">{{ subscription.topic }} (qos {{ subscription.qos }})</span>
            <BaseButton variant="ghost" :disabled="busy" @click="unsubscribeFromTopic(subscription.topic)">Unsubscribe</BaseButton>
          </li>
        </ul>
      </div>

      <div>
        <p class="text-xs uppercase tracking-wide text-gray-400 mb-2">Latest topic messages</p>
        <div v-if="devices.mqtt.length === 0" class="text-sm text-gray-400">No MQTT messages received yet.</div>
        <ul v-else class="space-y-2">
          <li v-for="device in devices.mqtt" :key="device.id" class="rounded border border-gray-100 dark:border-gray-700 p-2">
            <div class="flex items-start justify-between gap-2">
              <div>
                <p v-if="device.alias" class="font-medium text-gray-700 dark:text-gray-200">{{ device.alias }}</p>
                <p class="font-mono text-xs text-gray-600 dark:text-gray-300">{{ device.state?.topic }}</p>
              </div>
              <BaseButton v-if="!editingAlias[device.id]" variant="ghost" :disabled="busy" @click="beginAliasEdit(device)">Alias</BaseButton>
            </div>
            <div v-if="editingAlias[device.id]" class="mt-2 flex flex-wrap items-center gap-2">
              <input
                v-model="aliasDrafts[device.id]"
                placeholder="Alias"
                class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-2 py-1 text-xs"
                @keydown="handleAliasKeydown($event, device)"
              />
              <BaseButton variant="ghost" :disabled="busy" @click="saveAlias(device)">Save</BaseButton>
              <BaseButton variant="ghost" :disabled="busy" @click="cancelAliasEdit(device.id)">Cancel</BaseButton>
            </div>
            <p class="font-mono text-xs text-gray-700 dark:text-gray-200 break-all">{{ JSON.stringify(device.state?.payload) }}</p>
          </li>
        </ul>
      </div>
    </CardBox>

    <CardBox id="matter" title="Matter devices">
      <p class="text-sm text-gray-600 dark:text-gray-300 mb-3">Discover Matter devices on your home network. Use Commission with a setup code to add a device to CORA.</p>
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div class="text-sm">
          <span class="font-medium text-gray-700 dark:text-gray-200">{{ devices.controllers.matter?.status || "stopped" }}</span>
          <span class="text-gray-400 ml-2">{{ devices.controllers.matter?.mode || devices.controllers.matter?.bridge }}</span>
        </div>
        <div class="flex flex-wrap gap-2">
          <BaseButton variant="ghost" :disabled="busy || devices.controllers.matter?.status !== 'ready'" @click="discoverMatter">Discover</BaseButton>
          <BaseButton :disabled="busy || devices.controllers.matter?.status !== 'ready'" @click="commissionMatter">Commission</BaseButton>
          <BaseButton variant="ghost" :disabled="busy || devices.controllers.matter?.status !== 'ready'" @click="refreshMatterNodes">Refresh</BaseButton>
          <BaseButton variant="ghost" :disabled="busy" @click="cleanupVirtual('matter')">Cleanup virtual</BaseButton>
        </div>
      </div>
      <div class="rounded border border-gray-200 dark:border-gray-700 p-3 mb-4 text-xs text-gray-500 dark:text-gray-300">
        <p class="font-medium text-gray-600 dark:text-gray-200 mb-2">Diagnostics</p>
        <div class="grid grid-cols-1 md:grid-cols-3 gap-2">
          <p><span class="text-gray-400">Last refresh:</span> {{ formatTimestamp(devices.controllers.matter?.lastRefreshAt) }}</p>
          <p><span class="text-gray-400">Recovered at:</span> {{ formatTimestamp(devices.controllers.matter?.recoveredAt) }}</p>
          <p><span class="text-gray-400">Storage ID:</span> {{ devices.controllers.matter?.storageId || "-" }}</p>
        </div>
        <p v-if="devices.controllers.matter?.lastRefreshError" class="mt-2 text-red-500">
          Last refresh error: {{ devices.controllers.matter.lastRefreshError }}
        </p>
      </div>
      <div class="rounded border border-gray-200 dark:border-gray-700 p-3 mb-4 space-y-3">
        <p class="text-xs uppercase tracking-wide text-gray-400">Commission device</p>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
          <input
            v-model="matterSetupInput"
            placeholder="Paste Matter setup payload or QR text"
            class="md:col-span-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm font-mono"
            @paste="handleMatterSetupPaste"
          />
          <BaseButton variant="ghost" :disabled="busy" @click="parseMatterSetupCode">Parse setup code</BaseButton>
          <div />
          <select v-model="matterCommissionMode" class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm">
            <option value="pairingCode">Manual / QR pairing code</option>
            <option value="passcode">Passcode + discriminator</option>
          </select>
          <input
            v-model="matterNodeId"
            placeholder="Optional local node id"
            class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm"
          />
          <input
            v-if="matterCommissionMode === 'pairingCode'"
            v-model="matterPairingCode"
            placeholder="MT:..."
            class="md:col-span-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm font-mono"
          />
          <template v-else>
            <input
              v-model="matterPasscode"
              placeholder="Passcode"
              class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm"
            />
            <input
              v-model="matterDiscriminator"
              placeholder="Discriminator (optional)"
              class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm"
            />
          </template>
          <input
            v-model.number="matterTimeoutSeconds"
            type="number"
            min="10"
            max="300"
            placeholder="Timeout seconds"
            class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm"
          />
          <BaseButton :disabled="busy || devices.controllers.matter?.status !== 'ready'" @click="commissionMatter">Commission</BaseButton>
        </div>
      </div>
      <div v-if="devices.matter.length === 0" class="text-sm text-gray-400">No Matter devices discovered yet.</div>
      <ul v-else class="divide-y divide-gray-100 dark:divide-gray-700">
        <li v-for="device in devices.matter" :key="device.id" class="py-3 flex items-start justify-between gap-4">
          <div class="min-w-0">
            <p class="font-medium text-gray-700 dark:text-gray-200">{{ device.name }}</p>
            <p class="text-xs text-gray-400 font-mono break-all">{{ device.id }}</p>
            <div v-if="editingAlias[device.id]" class="mt-2 flex flex-wrap items-center gap-2">
              <input v-model="aliasDrafts[device.id]" placeholder="Alias" class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-2 py-1 text-xs" @keydown="handleAliasKeydown($event, device)" />
              <BaseButton variant="ghost" :disabled="busy" @click="saveAlias(device)">Save</BaseButton>
              <BaseButton variant="ghost" :disabled="busy" @click="cancelAliasEdit(device.id)">Cancel</BaseButton>
            </div>
            <p class="text-xs text-gray-500 dark:text-gray-400 font-mono break-all mt-1">{{ JSON.stringify(device.state) }}</p>
          </div>
          <div class="flex gap-2 shrink-0">
            <BaseButton v-if="!editingAlias[device.id]" variant="ghost" :disabled="busy" @click="beginAliasEdit(device)">Alias</BaseButton>
            <BaseButton variant="ghost" :disabled="busy || devices.controllers.matter?.status !== 'ready'" @click="sendProtocolCommand(device, 'matter')">Send</BaseButton>
            <BaseButton variant="danger" :disabled="busy || devices.controllers.matter?.status !== 'ready'" @click="removeMatter(device)">Remove</BaseButton>
          </div>
        </li>
      </ul>
    </CardBox>

    <CardBox id="ble" title="Bluetooth Low Energy (BLE)">
      <p class="text-sm text-gray-600 dark:text-gray-300 mb-3">This bridge shows updates sent to CORA for Bluetooth tags and sensors. It does not scan for nearby Bluetooth devices.</p>
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div class="text-sm">
          <span class="font-medium text-gray-700 dark:text-gray-200">{{ devices.controllers.ble?.status || "stopped" }}</span>
          <span class="text-gray-400 ml-2">{{ devices.controllers.ble?.adapter }}</span>
        </div>
        <div class="flex flex-wrap gap-2">
          <BaseButton variant="ghost" :disabled="busy" @click="cleanupVirtual('ble')">Cleanup virtual</BaseButton>
        </div>
      </div>
      <div v-if="devices.ble.length === 0" class="text-sm text-gray-400">No Bluetooth devices have reported data yet.</div>
      <ul v-else class="divide-y divide-gray-100 dark:divide-gray-700">
        <li v-for="device in devices.ble" :key="device.id" class="py-3 flex items-start justify-between gap-4">
          <div class="min-w-0">
            <p class="font-medium text-gray-700 dark:text-gray-200">{{ device.name }}</p>
            <p class="text-xs text-gray-400 font-mono break-all">{{ device.id }}</p>
            <div v-if="editingAlias[device.id]" class="mt-2 flex flex-wrap items-center gap-2">
              <input v-model="aliasDrafts[device.id]" placeholder="Alias" class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-2 py-1 text-xs" @keydown="handleAliasKeydown($event, device)" />
              <BaseButton variant="ghost" :disabled="busy" @click="saveAlias(device)">Save</BaseButton>
              <BaseButton variant="ghost" :disabled="busy" @click="cancelAliasEdit(device.id)">Cancel</BaseButton>
            </div>
            <p class="text-xs text-gray-500 dark:text-gray-400 font-mono break-all mt-1">{{ JSON.stringify(device.state) }}</p>
          </div>
          <div class="flex gap-2 shrink-0">
            <BaseButton v-if="!editingAlias[device.id]" variant="ghost" :disabled="busy" @click="beginAliasEdit(device)">Alias</BaseButton>
            <BaseButton variant="ghost" :disabled="busy || devices.controllers.ble?.status !== 'ready'" @click="sendProtocolCommand(device, 'ble')">Send</BaseButton>
          </div>
        </li>
      </ul>
    </CardBox>
  </div>
</template>
