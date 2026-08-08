<script setup>
import { reactive } from "vue";
import BaseButton from "./BaseButton.vue";
import { useDevicesStore } from "../stores/devices.js";

const props = defineProps({
  initial: { type: Object, default: null },
});
const emit = defineEmits(["save", "cancel"]);
const devices = useDevicesStore();

function editableAction(action) {
  return {
    ...action,
    topic: action.protocol === "mqtt" ? action.topic || topicFromDevice(action.device) : action.topic || "",
    payload:
      (["zigbee", "mqtt", "matter", "ble"].includes(action.protocol)) && typeof action.payload !== "string"
        ? JSON.stringify(action.payload || {})
        : action.payload || "",
    value: action.protocol === "zwave" ? JSON.stringify(action.value ?? "") : "",
    valueKey:
      action.protocol === "zwave"
        ? findValueKey(action.device, action.valueId) || (action.valueId ? "__saved__" : "")
        : "",
  };
}

const form = reactive(
  props.initial
    ? {
        ...structuredClone(props.initial),
        actions: structuredClone(props.initial.actions).map(editableAction),
      }
    : {
        name: "",
        enabled: true,
        trigger: { protocol: "zigbee", device: "", path: "", operator: "==", value: "" },
        actions: [{ protocol: "zigbee", device: "", payload: "", topic: "" }],
      }
);

function addAction() {
  form.actions.push({ protocol: "zigbee", device: "", payload: "", topic: "", valueKey: "", value: "" });
}

function removeAction(index) {
  form.actions.splice(index, 1);
}

function submit() {
  const parsed = {
    ...form,
    actions: form.actions.map((action) => {
      if (action.protocol === "zigbee") {
        return {
          protocol: "zigbee",
          device: action.device,
          payload: safeJsonParse(action.payload),
        };
      }
      if (action.protocol === "mqtt") {
        const topic = action.topic || topicFromDevice(action.device);
        return {
          protocol: "mqtt",
          device: action.device || `mqtt:${topic}`,
          topic,
          payload: safeJsonParse(action.payload),
        };
      }
      if (["matter", "ble"].includes(action.protocol)) {
        return {
          protocol: action.protocol,
          device: action.device,
          payload: safeJsonParse(action.payload),
        };
      }
      const entry = valueEntries(action.device).find((candidate) => candidate.key === action.valueKey);
      return {
        protocol: "zwave",
        device: action.device,
        valueId: entry?.valueId || action.valueId,
        value: coerce(action.value),
      };
    }),
    trigger: {
      ...form.trigger,
      device:
        form.trigger.protocol === "mqtt"
          ? `mqtt:${topicFromDevice(form.trigger.device || "")}`
          : form.trigger.device,
      value: coerce(form.trigger.value),
    },
  };
  emit("save", parsed);
}

function protocolDevices(protocol) {
  if (protocol === "zigbee") return devices.zigbee;
  if (protocol === "zwave") return devices.zwave;
  if (protocol === "matter") return devices.matter;
  if (protocol === "ble") return devices.ble;
  return devices.mqtt;
}

function topicFromDevice(deviceId) {
  if (typeof deviceId !== "string") return "";
  return deviceId.replace(/^mqtt:/, "");
}

function valueEntries(deviceId) {
  return Object.values(devices.devices[deviceId]?.values || {});
}

function findValueKey(deviceId, valueId) {
  if (!valueId) return "";
  return valueEntries(deviceId).find(
    (entry) => JSON.stringify(entry.valueId) === JSON.stringify(valueId)
  )?.key || "";
}

function valueLabel(entry) {
  return entry.metadata?.label || entry.propertyName || String(entry.valueId.property);
}

function isRuleSettable(entry) {
  return entry.metadata?.writeable && ["boolean", "number", "string"].includes(entry.metadata.type);
}

function safeJsonParse(text) {
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return text; // plain value like ON, or a bare number/bool the user typed unquoted
  }
}

function coerce(value) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    // Continue with simple coercion for unquoted strings.
  }
  if (value === "true") return true;
  if (value === "false") return false;
  if (value !== "" && !Number.isNaN(Number(value))) return Number(value);
  return value;
}
</script>

<template>
  <form class="space-y-5 text-sm" @submit.prevent="submit">
    <div>
      <label class="block text-gray-500 dark:text-gray-400 mb-1">Rule name</label>
      <input
        v-model="form.name"
        required
        placeholder="Turn on hallway light at motion"
        class="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-gray-800 dark:text-gray-100"
      />
    </div>

    <fieldset class="border border-gray-200 dark:border-gray-600 rounded-lg p-4">
      <legend class="px-1 text-gray-500 dark:text-gray-400">When</legend>
      <div class="grid grid-cols-2 gap-3">
        <select
          v-model="form.trigger.protocol"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
        >
          <option value="zigbee">Zigbee device</option>
          <option value="zwave">Z-Wave value</option>
          <option value="mqtt">MQTT message</option>
          <option value="matter">Matter state</option>
          <option value="ble">BLE state</option>
        </select>
        <select
          v-if="form.trigger.protocol !== 'mqtt'"
          v-model="form.trigger.device"
          required
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
        >
          <option value="" disabled>Select device</option>
          <option v-if="form.trigger.device && !devices.devices[form.trigger.device]" :value="form.trigger.device">{{ form.trigger.device }} (unavailable)</option>
          <option v-for="device in protocolDevices(form.trigger.protocol)" :key="device.id" :value="device.id">{{ device.name }}</option>
        </select>
        <input
          v-else
          v-model="form.trigger.device"
          required
          placeholder="topic, e.g. home/livingroom/temperature"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 font-mono text-xs"
        />

        <input
          v-if="form.trigger.protocol === 'zigbee'"
          v-model="form.trigger.path"
          placeholder="path, e.g. occupancy"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
        />
        <select
          v-else-if="form.trigger.protocol === 'zwave'"
          v-model="form.trigger.path"
          required
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
        >
          <option value="" disabled>Select value</option>
          <option v-if="form.trigger.path && !valueEntries(form.trigger.device).some((entry) => entry.key === form.trigger.path)" :value="form.trigger.path">Unavailable saved value</option>
          <option v-for="entry in valueEntries(form.trigger.device)" :key="entry.key" :value="entry.key">{{ valueLabel(entry) }}</option>
        </select>
        <input
          v-else
          v-model="form.trigger.path"
          :placeholder="form.trigger.protocol === 'mqtt' ? 'payload path, e.g. payload.temperature' : 'state path, e.g. on'"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
        />

        <select
          v-model="form.trigger.operator"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
        >
          <option value="==">equals</option>
          <option value="!=">not equals</option>
          <option value=">">greater than</option>
          <option value="<">less than</option>
          <option value=">=">greater or equal</option>
          <option value="<=">less or equal</option>
        </select>
        <input
          v-model="form.trigger.value"
          placeholder="value, e.g. true"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
        />
      </div>
    </fieldset>

    <fieldset class="border border-gray-200 dark:border-gray-600 rounded-lg p-4 space-y-3">
      <legend class="px-1 text-gray-500 dark:text-gray-400">Then</legend>
      <div
        v-for="(action, i) in form.actions"
        :key="i"
        class="grid grid-cols-1 md:grid-cols-[1fr_1fr_1fr_1fr_auto] gap-3 items-start"
      >
        <select
          v-model="action.protocol"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
        >
          <option value="zigbee">Zigbee device</option>
          <option value="zwave">Z-Wave value</option>
          <option value="mqtt">MQTT publish</option>
          <option value="matter">Matter command</option>
          <option value="ble">BLE command</option>
        </select>
        <select
          v-if="action.protocol !== 'mqtt'"
          v-model="action.device"
          required
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
        >
          <option value="" disabled>Select device</option>
          <option v-if="action.device && !devices.devices[action.device]" :value="action.device">{{ action.device }} (unavailable)</option>
          <option v-for="device in protocolDevices(action.protocol)" :key="device.id" :value="device.id">{{ device.name }}</option>
        </select>
        <input
          v-else
          v-model="action.topic"
          required
          placeholder="topic, e.g. home/lights/hallway/set"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 font-mono text-xs"
        />
        <input
          v-if="['zigbee', 'mqtt', 'matter', 'ble'].includes(action.protocol)"
          v-model="action.payload"
          :placeholder="action.protocol === 'mqtt' ? 'ON or JSON payload' : 'JSON object payload'"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 font-mono text-xs"
        />
        <template v-else>
          <select
            v-model="action.valueKey"
            required
            class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2"
          >
            <option value="" disabled>Select writable value</option>
            <option v-if="action.valueKey === '__saved__'" value="__saved__">Unavailable saved value</option>
            <option v-for="entry in valueEntries(action.device).filter(isRuleSettable)" :key="entry.key" :value="entry.key">{{ valueLabel(entry) }}</option>
          </select>
          <input
            v-model="action.value"
            required
            placeholder="true, 50, or text"
            class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 font-mono text-xs"
          />
        </template>
        <div v-if="['zigbee', 'mqtt', 'matter', 'ble'].includes(action.protocol)" />
        <BaseButton
          v-if="form.actions.length > 1"
          type="button"
          variant="ghost"
          @click="removeAction(i)"
          >✕</BaseButton
        >
      </div>
      <BaseButton type="button" variant="ghost" @click="addAction">+ Add action</BaseButton>
    </fieldset>

    <label class="flex items-center gap-2">
      <input type="checkbox" v-model="form.enabled" />
      Enabled
    </label>

    <div class="flex gap-2">
      <BaseButton type="submit">Save rule</BaseButton>
      <BaseButton type="button" variant="ghost" @click="emit('cancel')">Cancel</BaseButton>
    </div>
  </form>
</template>
