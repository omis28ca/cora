<script setup>
import { computed } from "vue";
import HomeIcon from "./HomeIcon.vue";
import { formatMetric } from "../utils/deviceModel.js";

const props = defineProps({
  group: { type: Object, default: null },
  device: { type: Object, default: null },
  busy: { type: Boolean, default: false },
  shape: { type: String, default: "ellipse" }, // "ellipse" | "card"
});

const emit = defineEmits(["select-device", "toggle", "adjust", "level"]);

const siblings = computed(() => (props.group?.devices || []).filter((item) => item.id !== props.device?.id));

const quickToggles = computed(() => siblings.value.filter((item) => item.power).slice(0, 2));

const readout = computed(() => {
  const device = props.device;
  if (!device) return { value: "—", label: "No devices" };
  if (device.temperature) {
    return {
      value: Math.round(device.temperature.value),
      unit: device.temperature.unit,
      label: props.group?.key === "pool" ? "Water temperature" : "Temperature",
    };
  }
  if (device.setpoint) {
    return { value: Math.round(device.setpoint.value), unit: device.setpoint.unit, label: "Target temperature" };
  }
  if (device.level) {
    return { value: device.level.value, unit: "%", label: "Brightness" };
  }
  if (device.metrics?.length) {
    const metric = device.metrics[0];
    return { value: formatMetric(metric), label: metric.label };
  }
  if (device.power) {
    return { value: device.power.on ? "On" : "Off", label: "Power" };
  }
  return { value: "—", label: "No live state" };
});

const adjustable = computed(() => props.device?.setpoint || props.device?.level || null);

const adjustLabel = computed(() => {
  const device = props.device;
  if (device?.setpoint) return `Set to ${Math.round(device.setpoint.value * 10) / 10}${device.setpoint.unit}`;
  if (device?.level) return `Set to ${device.level.value}%`;
  return "";
});

const status = computed(() => {
  const device = props.device;
  if (!device) return null;
  if (device.online === false) return { tone: "bg-red-400", text: "Offline" };
  if (device.setpoint && device.temperature) {
    const heating = device.setpoint.value > device.temperature.value + 0.2;
    return heating ? { tone: "bg-amber-400", text: "Heating" } : { tone: "bg-emerald-400", text: "At temperature" };
  }
  if (device.power) return device.power.on ? { tone: "bg-emerald-400", text: "On" } : { tone: "bg-gray-400", text: "Off" };
  return { tone: "bg-sky-400", text: "Reporting" };
});

function step(direction) {
  emit("adjust", direction);
}
</script>

<template>
  <div
    class="relative flex flex-col items-center justify-center text-center text-white"
    :class="
      shape === 'ellipse'
        ? 'h-full w-full rounded-[50%] border border-white/25 bg-white/10 px-[11%] py-[5%] backdrop-blur-xl shadow-[0_0_60px_rgba(0,0,0,0.35)]'
        : 'gap-3 rounded-3xl border border-white/20 bg-white/10 p-5 backdrop-blur-xl'
    "
  >
    <div v-if="!group" class="text-sm text-white/70">No devices discovered yet.</div>

    <template v-else>
      <!-- device selector -->
      <div
        v-if="group.devices.length > 1"
        class="flex max-w-full items-center gap-1 rounded-full border border-white/20 bg-black/20 p-1"
      >
        <button
          v-for="item in group.devices.slice(0, 3)"
          :key="item.id"
          type="button"
          class="max-w-[110px] truncate rounded-full px-3 py-1 text-xs font-medium transition"
          :class="item.id === device?.id ? 'bg-cyan-400/90 text-slate-900' : 'text-white/75 hover:text-white'"
          @click="emit('select-device', item.id)"
        >
          {{ item.name }}
        </button>
      </div>

      <!-- primary readout -->
      <div class="mt-1.5 leading-none">
        <span class="text-4xl font-light tracking-tight lg:text-6xl">{{ readout.value }}</span>
        <span v-if="readout.unit" class="ml-1 align-top text-xl font-light lg:text-2xl">{{ readout.unit }}</span>
      </div>
      <div class="mt-1 text-xs text-white/70 lg:text-sm">{{ readout.label }}</div>

      <!-- adjust row -->
      <div v-if="adjustable" class="mt-2 flex items-center gap-2 lg:mt-3 lg:gap-3">
        <button
          type="button"
          class="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/25 bg-white/10 transition hover:bg-white/20 disabled:opacity-40 lg:h-11 lg:w-11"
          :disabled="busy"
          aria-label="Decrease"
          @click="step(-1)"
        >
          <HomeIcon name="minus" :size="18" />
        </button>
        <div class="rounded-full border border-white/25 bg-white/10 px-4 py-2 text-sm font-medium whitespace-nowrap lg:px-5 lg:py-2.5">
          {{ adjustLabel }}
        </div>
        <button
          type="button"
          class="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/25 bg-white/10 transition hover:bg-white/20 disabled:opacity-40 lg:h-11 lg:w-11"
          :disabled="busy"
          aria-label="Increase"
          @click="step(1)"
        >
          <HomeIcon name="plus" :size="18" />
        </button>
      </div>

      <!-- main power -->
      <button
        v-else-if="device?.power"
        type="button"
        class="mt-2 flex items-center gap-2 rounded-full border border-white/25 px-5 py-2 text-sm font-medium transition disabled:opacity-40 lg:mt-3 lg:py-2.5"
        :class="device.power.on ? 'bg-cyan-400/90 text-slate-900' : 'bg-white/10 hover:bg-white/20'"
        :disabled="busy"
        @click="emit('toggle', device)"
      >
        <HomeIcon name="power" :size="18" />
        {{ device.power.on ? "Turn off" : "Turn on" }}
      </button>

      <!-- status -->
      <div v-if="status" class="mt-1.5 flex items-center gap-2 text-xs text-white/80 lg:text-sm">
        <span class="h-2 w-2 rounded-full" :class="status.tone" />
        {{ status.text }}
      </div>

      <!-- secondary quick actions -->
      <div
        v-if="quickToggles.length"
        class="mt-2 flex w-full items-center justify-center gap-2 border-t border-white/15 pt-2 lg:mt-3 lg:pt-3"
      >
        <button
          v-for="item in quickToggles"
          :key="item.id"
          type="button"
          class="flex min-w-0 flex-1 max-w-[46%] items-center justify-center gap-2 rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-xs transition hover:bg-white/15 disabled:opacity-40 lg:py-2"
          :disabled="busy"
          @click="emit('toggle', item)"
        >
          <HomeIcon :name="group.icon" :size="16" />
          <span class="truncate">{{ item.name }}</span>
          <span :class="item.power.on ? 'text-cyan-300' : 'text-white/50'">{{ item.power.on ? "On" : "Off" }}</span>
        </button>
      </div>
    </template>
  </div>
</template>

