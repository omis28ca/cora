<script setup>
import { computed } from "vue";
import CardBox from "./CardBox.vue";

const props = defineProps({
  widget: { type: Object, required: true },
  devices: { type: Object, required: true },
  rules: { type: Object, required: true },
});

const title = computed(() => props.widget.title || defaultTitle(props.widget.type));
const enabledRules = computed(() => props.rules.rules.filter((rule) => rule.enabled).length);
const zigbeeRows = computed(() => props.devices.zigbee.slice(0, Number(props.widget.config?.limit || 8)));
const matterRows = computed(() => props.devices.matter.slice(0, Number(props.widget.config?.limit || 8)));

function defaultTitle(type) {
  return {
    "zigbee-count": "Zigbee devices",
    "zwave-count": "Z-Wave nodes",
    "matter-count": "Matter devices",
    "ble-count": "BLE devices",
    "mqtt-count": "MQTT devices",
    "rules-enabled": "Active rules",
    "recent-zigbee": "Recent Zigbee activity",
    "recent-matter": "Recent Matter activity",
  }[type] || type;
}

function formatTime(value) {
  if (!value) return "-";
  return new Date(value).toLocaleTimeString();
}
</script>

<template>
  <CardBox :title="title">
    <template v-if="widget.type === 'zigbee-count'">
      <p class="text-3xl font-bold text-gray-800 dark:text-gray-100">{{ devices.zigbee.length }}</p>
      <p class="text-sm text-gray-400 mt-1">coordinator: {{ devices.controllers.zigbee.status }}</p>
    </template>

    <template v-else-if="widget.type === 'zwave-count'">
      <p class="text-3xl font-bold text-gray-800 dark:text-gray-100">{{ devices.zwave.length }}</p>
      <p class="text-sm text-gray-400 mt-1">controller: {{ devices.controllers.zwave.status }}</p>
    </template>

    <template v-else-if="widget.type === 'matter-count'">
      <p class="text-3xl font-bold text-gray-800 dark:text-gray-100">{{ devices.matter.length }}</p>
      <p class="text-sm text-gray-400 mt-1">controller: {{ devices.controllers.matter?.status || "stopped" }}</p>
    </template>

    <template v-else-if="widget.type === 'ble-count'">
      <p class="text-3xl font-bold text-gray-800 dark:text-gray-100">{{ devices.ble.length }}</p>
      <p class="text-sm text-gray-400 mt-1">controller: {{ devices.controllers.ble?.status || "stopped" }}</p>
    </template>

    <template v-else-if="widget.type === 'mqtt-count'">
      <p class="text-3xl font-bold text-gray-800 dark:text-gray-100">{{ devices.mqtt.length }}</p>
      <p class="text-sm text-gray-400 mt-1">broker: {{ devices.controllers.mqtt?.status || "stopped" }}</p>
    </template>

    <template v-else-if="widget.type === 'rules-enabled'">
      <p class="text-3xl font-bold text-gray-800 dark:text-gray-100">
        {{ enabledRules }} <span class="text-lg text-gray-400">/ {{ rules.rules.length }}</span>
      </p>
      <p class="text-sm text-gray-400 mt-1">enabled automations</p>
    </template>

    <template v-else-if="widget.type === 'recent-matter'">
      <div v-if="matterRows.length === 0" class="text-sm text-gray-400">No Matter devices discovered yet.</div>
      <table v-else class="w-full text-sm">
        <thead>
          <tr class="text-left text-gray-400 border-b border-gray-100 dark:border-gray-700">
            <th class="py-2 font-medium">Device</th>
            <th class="py-2 font-medium">State</th>
            <th class="py-2 font-medium">Updated</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="device in matterRows" :key="device.id" class="border-b border-gray-50 dark:border-gray-700/50">
            <td class="py-2 text-gray-700 dark:text-gray-200">{{ device.name }}</td>
            <td class="py-2 text-gray-500 dark:text-gray-400 font-mono text-xs break-all">{{ JSON.stringify(device.state) }}</td>
            <td class="py-2 text-gray-400 text-xs">{{ formatTime(device._lastUpdated) }}</td>
          </tr>
        </tbody>
      </table>
    </template>

    <template v-else>
      <div v-if="zigbeeRows.length === 0" class="text-sm text-gray-400">No Zigbee devices paired yet.</div>
      <table v-else class="w-full text-sm">
        <thead>
          <tr class="text-left text-gray-400 border-b border-gray-100 dark:border-gray-700">
            <th class="py-2 font-medium">Device</th>
            <th class="py-2 font-medium">State</th>
            <th class="py-2 font-medium">Updated</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="device in zigbeeRows" :key="device.id" class="border-b border-gray-50 dark:border-gray-700/50">
            <td class="py-2 text-gray-700 dark:text-gray-200">{{ device.name }}</td>
            <td class="py-2 text-gray-500 dark:text-gray-400 font-mono text-xs break-all">{{ JSON.stringify(device.state) }}</td>
            <td class="py-2 text-gray-400 text-xs">{{ formatTime(device._lastUpdated) }}</td>
          </tr>
        </tbody>
      </table>
    </template>
  </CardBox>
</template>

