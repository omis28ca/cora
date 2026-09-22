<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import HomeIcon from "../components/HomeIcon.vue";
import HomeControlPanel from "../components/HomeControlPanel.vue";
import menuAside from "../menuAside.js";
import { useDevicesStore } from "../stores/devices.js";
import { useNotice } from "../composables/useNotice.js";
import { describeAll, groupByCategory, setLevel, setPower, setSetpoint } from "../utils/deviceModel.js";

const devices = useDevicesStore();
const notice = useNotice();

const activeKey = ref(null);
const activeDeviceId = ref(null);
const busy = ref(false);
const menuOpen = ref(false);
const now = ref(new Date());
let clockTimer = null;

// The nav chrome is hidden on this route, so expose the other pages here.
const navLinks = menuAside.filter((item) => item.to !== "/");

onMounted(() => {
  clockTimer = setInterval(() => (now.value = new Date()), 15000);
});

onBeforeUnmount(() => {
  if (clockTimer) clearInterval(clockTimer);
});

const models = computed(() => describeAll(devices.devices));
const groups = computed(() => groupByCategory(models.value));

const activeGroup = computed(
  () => groups.value.find((group) => group.key === activeKey.value) || groups.value[0] || null
);

const activeDevice = computed(() => {
  const list = activeGroup.value?.devices || [];
  return list.find((item) => item.id === activeDeviceId.value) || list[0] || null;
});

// Keep the selection valid while live updates flow in.
watch(
  groups,
  (list) => {
    if (!list.length) {
      activeKey.value = null;
      return;
    }
    if (!list.some((group) => group.key === activeKey.value)) activeKey.value = list[0].key;
  },
  { immediate: true }
);

watch(activeGroup, (group) => {
  const list = group?.devices || [];
  if (!list.some((item) => item.id === activeDeviceId.value)) {
    activeDeviceId.value = list[0]?.id || null;
  }
});

/* ---------------- radial placement ---------------- */

function spread(from, to, count) {
  if (count <= 0) return [];
  if (count === 1) return [(from + to) / 2];
  const stepSize = (to - from) / (count - 1);
  return Array.from({ length: count }, (_, i) => from + stepSize * i);
}

const ringItems = computed(() => {
  const list = groups.value.slice(0, 8);
  const leftCount = Math.ceil(list.length / 2);
  const left = spread(142, 218, leftCount);
  const right = spread(-38, 38, list.length - leftCount);
  let li = 0;
  let ri = 0;
  return list.map((group, index) => {
    const angle = index % 2 === 0 ? left[li++] : right[ri++];
    const rad = (angle * Math.PI) / 180;
    return {
      ...group,
      x: 50 + 41 * Math.cos(rad),
      y: 50 + 38 * Math.sin(rad),
    };
  });
});

/* ---------------- header / footer ---------------- */

const clock = computed(() =>
  now.value.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
);

const totalPower = computed(() => {
  const solar = groups.value.find((group) => group.key === "solar");
  const source = solar ? solar.devices : models.value;
  const watts = source.reduce((sum, device) => {
    const metric = (device.metrics || []).find((item) => item.unit === "W");
    return sum + (typeof metric?.value === "number" ? metric.value : 0);
  }, 0);
  if (!watts) return null;
  return watts >= 1000 ? `${(watts / 1000).toFixed(1)} kW` : `${Math.round(watts)} W`;
});

const activeCount = computed(() => models.value.filter((device) => device.power?.on).length);

/* ---------------- actions ---------------- */

async function run(action, successMessage) {
  if (busy.value) return;
  busy.value = true;
  try {
    await action();
    if (successMessage) notice.show(successMessage, "success");
  } catch (error) {
    notice.show(error.message || "Command failed", "error", 6000);
  } finally {
    busy.value = false;
  }
}

function selectGroup(key) {
  activeKey.value = key;
  activeDeviceId.value = null;
}

function toggleDevice(model) {
  if (!model?.power) return;
  const next = !model.power.on;
  run(() => setPower(devices, model, next), `${model.name} ${next ? "on" : "off"}`);
}

function adjust(direction) {
  const device = activeDevice.value;
  if (!device) return;
  if (device.setpoint) {
    const { value, min, max, step } = device.setpoint;
    const next = Math.min(max, Math.max(min, value + direction * (step || 0.5)));
    run(() => setSetpoint(devices, device, next), `${device.name} set to ${next}${device.setpoint.unit}`);
    return;
  }
  if (device.level) {
    const next = Math.min(100, Math.max(0, device.level.value + direction * (device.level.step || 5)));
    run(() => setLevel(devices, device, next), `${device.name} at ${next}%`);
  }
}

function toggleGroup() {
  const group = activeGroup.value;
  if (!group) return;
  const targets = group.devices.filter((device) => device.power);
  if (!targets.length) return;
  const next = !targets.some((device) => device.power.on);
  run(async () => {
    // One unreachable device should not hide the ones that did switch.
    const results = await Promise.allSettled(targets.map((device) => setPower(devices, device, next)));
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length) {
      throw new Error(
        failed.length === targets.length
          ? failed[0].reason?.message || "No device accepted the command"
          : `${failed.length} of ${targets.length} devices failed: ${failed[0].reason?.message || "unknown error"}`
      );
    }
  }, `${group.label} ${next ? "on" : "off"}`);
}

function groupSummary(group) {
  const powered = group.devices.filter((device) => device.power);
  if (powered.length) {
    const on = powered.filter((device) => device.power.on).length;
    return on ? `${on} on` : "All off";
  }
  return `${group.devices.length} device${group.devices.length === 1 ? "" : "s"}`;
}
</script>

<template>
  <div class="relative flex h-full min-h-[100dvh] flex-col overflow-hidden bg-slate-950 text-white select-none">
    <!-- ambient background -->
    <div class="pointer-events-none absolute inset-0">
      <div class="absolute inset-0 bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950" />
      <div class="absolute inset-x-0 top-0 h-2/3 bg-gradient-to-b from-sky-900/50 to-transparent" />
      <div class="absolute -left-24 bottom-0 h-80 w-80 rounded-full bg-cyan-500/20 blur-3xl" />
      <div class="absolute -right-24 bottom-10 h-80 w-80 rounded-full bg-amber-500/15 blur-3xl" />
      <div class="absolute left-1/2 top-1/3 h-96 w-96 -translate-x-1/2 rounded-full bg-sky-400/10 blur-3xl" />
    </div>

    <!-- top bar -->
    <div class="relative z-20 flex shrink-0 items-center justify-between px-5 py-2.5">
      <div class="text-xl font-light tracking-[0.35em] text-white lg:text-2xl">CORA</div>
      <div class="flex items-center gap-3 text-sm text-white/80">
        <HomeIcon name="wifi" :size="20" :class="devices.connected ? 'text-white' : 'text-white/40'" />
        <span class="tabular-nums">{{ clock }}</span>
        <button
          type="button"
          class="grid h-9 w-9 place-items-center rounded-full border border-white/20 bg-white/5 transition hover:bg-white/15"
          aria-label="Open menu"
          @click="menuOpen = !menuOpen"
        >
          <HomeIcon name="chip" :size="18" />
        </button>
      </div>
    </div>

    <!-- settings launcher -->
    <div v-if="menuOpen" class="absolute inset-0 z-30" @click="menuOpen = false">
      <div
        class="absolute right-4 top-14 w-52 overflow-hidden rounded-2xl border border-white/20 bg-slate-900/95 backdrop-blur-xl shadow-2xl"
        @click.stop
      >
        <RouterLink
          v-for="item in navLinks"
          :key="item.to"
          :to="item.to"
          class="flex items-center gap-3 px-4 py-3 text-sm text-white/85 transition hover:bg-white/10"
          @click="menuOpen = false"
        >
          <span>{{ item.icon }}</span>
          <span>{{ item.label }}</span>
        </RouterLink>
      </div>
    </div>

    <!-- radial stage (large screens) -->
    <div class="relative z-10 mx-auto hidden w-full max-w-5xl flex-1 min-h-0 md:block">
      <svg class="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        <ellipse cx="50" cy="50" rx="41" ry="38" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="0.2" />
      </svg>

      <button
        v-for="group in ringItems"
        :key="group.key"
        type="button"
        class="absolute flex w-[19%] min-w-[118px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-0.5 rounded-[50%] border px-3 py-4 backdrop-blur-md transition lg:gap-1 lg:py-5"
        :class="
          group.key === activeGroup?.key
            ? 'border-cyan-300/80 bg-cyan-400/20 shadow-[0_0_35px_rgba(34,211,238,0.45)]'
            : 'border-white/20 bg-white/10 hover:bg-white/20'
        "
        :style="{ left: `${group.x}%`, top: `${group.y}%` }"
        @click="selectGroup(group.key)"
      >
        <HomeIcon :name="group.icon" :size="26" />
        <span class="text-[13px] font-medium leading-tight lg:text-sm">{{ group.label }}</span>
        <span class="text-[11px] leading-tight text-white/60">{{ groupSummary(group) }}</span>
      </button>

      <div class="absolute left-1/2 top-1/2 h-[74%] w-[44%] min-w-[300px] -translate-x-1/2 -translate-y-1/2">
        <HomeControlPanel
          :group="activeGroup"
          :device="activeDevice"
          :busy="busy"
          shape="ellipse"
          @select-device="activeDeviceId = $event"
          @toggle="toggleDevice"
          @adjust="adjust"
        />
      </div>
    </div>

    <!-- compact stage (small screens) -->
    <div class="relative z-10 flex-1 min-h-0 space-y-3 overflow-y-auto px-4 pb-3 md:hidden">
      <div class="grid grid-cols-3 gap-2">
        <button
          v-for="group in groups"
          :key="group.key"
          type="button"
          class="flex flex-col items-center gap-1 rounded-2xl border px-2 py-3 text-center transition"
          :class="
            group.key === activeGroup?.key
              ? 'border-cyan-300/80 bg-cyan-400/20'
              : 'border-white/20 bg-white/10'
          "
          @click="selectGroup(group.key)"
        >
          <HomeIcon :name="group.icon" :size="22" />
          <span class="text-xs">{{ group.label }}</span>
        </button>
      </div>
      <HomeControlPanel
        :group="activeGroup"
        :device="activeDevice"
        :busy="busy"
        shape="card"
        @select-device="activeDeviceId = $event"
        @toggle="toggleDevice"
        @adjust="adjust"
      />
    </div>

    <div v-if="!groups.length" class="relative z-10 px-6 pb-6 text-center text-sm text-white/60">
      No devices have been discovered yet. Pair a device from the
      <RouterLink to="/devices" class="underline">Devices</RouterLink> page to get started.
    </div>

    <!-- bottom bar -->
    <div
      class="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 px-5 py-2.5 text-sm"
    >
      <div class="flex items-center gap-4 text-white/80">
        <span class="flex items-center gap-2">
          <HomeIcon name="solar" :size="20" />
          {{ totalPower ? `Power ${totalPower}` : "No power metering" }}
        </span>
        <span class="hidden items-center gap-2 sm:flex">
          <HomeIcon name="power" :size="18" />
          {{ activeCount }} active
        </span>
        <button
          v-if="activeGroup?.devices.some((device) => device.power)"
          type="button"
          class="rounded-full border border-white/20 px-3 py-1 transition hover:bg-white/10 disabled:opacity-40"
          :disabled="busy"
          @click="toggleGroup"
        >
          Toggle all {{ activeGroup.label }}
        </button>
      </div>
      <div class="flex items-center gap-2 text-white/80">
        <span class="h-2 w-2 rounded-full" :class="devices.connected ? 'bg-emerald-400' : 'bg-red-400'" />
        {{ devices.connected ? "Home connected" : "Reconnecting…" }}
      </div>
    </div>
  </div>
</template>

