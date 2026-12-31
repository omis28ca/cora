<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { degrees, poolZones, radioAlerts, ringLayout } from "../utils/home.js";
import DeviceRecovery from "../components/DeviceRecovery.vue";
import { useRecovery } from "../composables/useRecovery.js";
import "../css/home.css";
import HomeRing from "../components/HomeRing.vue";
import HomeIcon from "../components/HomeIcon.vue";
import HomeControlPanel from "../components/HomeControlPanel.vue";
import HomeDeviceEditor from "../components/HomeDeviceEditor.vue";
import HomeCategories from "../components/HomeCategories.vue";
import menuAside from "../menuAside.js";
import { useDevicesStore } from "../stores/devices.js";
import { useNotice } from "../composables/useNotice.js";
import { CATEGORY_DEFS, describeAll, groupByCategory, setLevel, setPower, setSetpoint } from "../utils/deviceModel.js";

const devices = useDevicesStore();
const notice = useNotice();
const { recovery, now: recoveryTime, refresh } = useRecovery();
const recoveryDialog = ref(null);
const editor = ref(null);
const categories = ref(null);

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

const models = computed(() => describeAll(devices.devices, devices.homeCategories));
const groups = computed(() => groupByCategory(models.value, devices.homeCategories, devices.deviceOrders));
const alerts = computed(() => radioAlerts(models.value, recovery.value, devices.controllers, devices.connected));
const radioDevices = computed(() => models.value.filter(item =>
  item.protocol === "zigbee" || (item.protocol === "zwave" && Number(item.raw.radioId) !== devices.controllers.zwave.ownNodeId)
).sort((a, b) => Number(!!alerts.value[b.id]) - Number(!!alerts.value[a.id])));

function summary(list) {
  const issues = list.map(item => alerts.value[item.id]).filter(Boolean);
  const offline = issues.filter(label => /offline/i.test(label)).length;
  const waiting = issues.length - offline;
  return [offline && `${offline} offline`, waiting && `${waiting} waiting`].filter(Boolean).join(" · ");
}

function showRecovery() {
  menuOpen.value = false;
  refresh();
  recoveryDialog.value.showModal();
}

const activeGroup = computed(
  () => groups.value.find((group) => group.key === activeKey.value) || groups.value[0] || null
);

const zones = computed(() => {
  const group = activeGroup.value;
  if (group?.key !== "pool") return [];
  const list = poolZones(group.devices);
  return group.ordered ? list.sort((a, b) => group.devices.indexOf(a.primary) - group.devices.indexOf(b.primary)) : list;
});
const activeDevice = computed(() => {
  const list = activeGroup.value?.devices || [];
  return list.find(item => item.id === activeDeviceId.value) || zones.value.at(-1)?.primary || list[0] || null;
});
const zone = computed(() => zones.value.find(item => item.primary === activeDevice.value));
const pendingLayout = ref(null);
const savingLayout = computed(() => pendingLayout.value !== null);
const layout = computed(() => pendingLayout.value ?? devices.homeLayout);
const deviceDrag = ref(null);
const otherTargets = computed(() => {
  const shown = new Set(ringLayout(groups.value, activeGroup.value, layout.value).map(slot => slot.group.key));
  return [...devices.homeCategories, ...CATEGORY_DEFS].filter(item => !shown.has(item.key));
});

function moveDevice(item, key) {
  const destination = [...CATEGORY_DEFS, ...devices.homeCategories].find(group => group.key === key);
  if (!destination || item.category === key) return;
  run(async () => {
    await devices.setDeviceDisplay(item.id, { homeCategory: key });
    activeKey.value = key;
    activeDeviceId.value = item.id;
  }, `${item.name} moved to ${destination.label}`);
}
async function saveLayout(next) {
  if (savingLayout.value) return;
  pendingLayout.value = next;
  try {
    await devices.saveHomeLayout(next);
    notice.show(next.length ? "Category positions saved" : "Default positions restored", "success");
  } catch (error) {
    notice.show(error.message || "Could not save category positions", "error");
  } finally {
    pendingLayout.value = null;
  }
}
const unit = ref(localStorage.getItem("cora.temperature") || "°F");
function changeUnit() {
  unit.value = unit.value === "°F" ? "°C" : "°F";
  localStorage.setItem("cora.temperature", unit.value);
}

// Keep the selection valid while live updates flow in.
watch(
  groups,
  (list) => {
    if (!list.length) {
      activeKey.value = null;
      return;
    }
    if (!list.some((group) => group.key === activeKey.value)) {
      const visible = ringLayout(list, null, layout.value);
      activeKey.value = visible.some(slot => slot.group === list[0]) ? list[0].key : visible[0].group.key;
    }
  },
  { immediate: true }
);

watch(activeGroup, group => {
  if (!group?.devices.some(item => item.id === activeDeviceId.value)) activeDeviceId.value = activeDevice.value?.id ?? null;
});

/* ---------------- header / footer ---------------- */

const clock = computed(() =>
  now.value.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
);

const hasSolar = computed(() => groups.value.some(group => group.key === "solar"));
const totalPower = computed(() => {
  const solar = groups.value.find((group) => group.key === "solar");
  const source = solar ? solar.devices : models.value;
  const watts = source.reduce((sum, device) => {
    const metric = (device.metrics || []).find((item) => item.unit === "W");
    return sum + (typeof metric?.value === "number" ? metric.value : 0);
  }, 0);
  if (!source.some(device => device.metrics?.some(item => item.unit === "W"))) return null;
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

function edited(id) {
  const item = models.value.find(model => model.id === id);
  if (!item) return;
  // Names can change the inferred category, so follow the edited device.
  activeKey.value = item.category;
  activeDeviceId.value = id;
  menuOpen.value = false;
  notice.show("Device updated", "success");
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
    const next = value + direction * step;
    if (next < min || next > max) {
      notice.show("That setting is outside the device’s temperature range.", "warning");
      return;
    }
    const display = degrees({ ...device.setpoint, value: next }, unit.value);
    run(() => setSetpoint(devices, device, next), `${device.name} set to ${Number(display.toFixed(1))}${unit.value}`);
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

</script>

<template>
  <div class="cora-home" @keydown.esc="menuOpen = false">
    <div class="home-screen">
      <header>
        <button class="brand" aria-label="Open menu" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">CORA</button>
        <button class="clock" aria-label="Open menu and settings" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">
          <HomeIcon name="wifi" :style="{opacity: devices.connected ? 1 : .45}" />{{ clock }}
        </button>
      </header>

      <div v-if="groups.length" class="home-stage">
        <div class="orbit" aria-hidden="true"></div>
        <HomeRing :groups="groups" :selected="activeGroup" :layout="layout" :saving="savingLayout || !!deviceDrag"
          :device-target="deviceDrag?.target"
          :summary="summary" @move="saveLayout" @select="selectGroup" />
        <HomeControlPanel :group="activeGroup" :device="activeDevice" :busy="busy"
          :zones="zones" :zone="zone" :unit="unit" @change-unit="changeUnit"
          :alerts="alerts" @recovery="showRecovery" @edit="editor.open($event)"
          @drag-device="deviceDrag = $event" @move-device="moveDevice"
          @select-device="activeDeviceId = $event" @toggle="toggleDevice" @adjust="adjust">
          <template #destinations>
            <div class="device-targets">
              <strong>Drop on a category</strong>
              <div>
                <span v-for="item in otherTargets" :key="item.key" :data-device-target="item.key"
                  :class="{highlighted: deviceDrag?.target === item.key}">
                  <HomeIcon :name="item.icon" :size="18" /><span>{{ item.label }}</span>
                </span>
              </div>
            </div>
          </template>
          <template #recovery>
            <DeviceRecovery :key="activeDevice.id" :device="activeDevice.raw" :compact="alerts[activeDevice.id]"
              :info="recovery?.[activeDevice.id]" :loading="!recovery" :now="recoveryTime" :busy="busy" @refresh="refresh" />
          </template>
        </HomeControlPanel>
      </div>
      <div v-else class="lens home-empty">
        <p>{{ devices.connected ? "No devices discovered yet" : "Connecting to Cora…" }}</p>
        <RouterLink class="glass" to="/devices">Manage devices</RouterLink>
      </div>

      <footer>
        <button @click="menuOpen = true">
          <HomeIcon name="solar" />
          {{ totalPower ? (hasSolar ? "Solar " : "Power ") + totalPower : "No power metering" }}
        </button>
        <button v-if="summary(radioDevices)" class="recovery-summary" @click="showRecovery">
          <HomeIcon name="refresh" />{{ summary(radioDevices) }}
        </button>
        <span><i class="signal" :class="{ down: !devices.connected }"></i>
          {{ devices.connected ? "Home connected" : "Reconnecting…" }}
        </span>
      </footer>
    </div>
    <HomeDeviceEditor ref="editor" @saved="edited" @create-category="categories.open(true)" />
    <HomeCategories ref="categories" @created="editor.selectCategory($event)" />
    <dialog ref="recoveryDialog" class="radio-dialog dark" aria-labelledby="recovery-heading"
      @click.self="recoveryDialog.close()">
      <div>
        <header>
          <h2 id="recovery-heading">Device recovery</h2>
          <button autofocus @click="recoveryDialog.close()">Close ×</button>
        </header>
        <article v-for="item in radioDevices" :key="item.id">
          <div class="flex items-center gap-2">
            <HomeIcon :name="item.icon" class="shrink-0 text-cyan-200" />
            <h3>{{ item.name }} <span v-if="alerts[item.id]">· {{ alerts[item.id] }}</span></h3>
            <button class="home-edit" :aria-label="'Edit ' + item.name" title="Edit device" @click="editor.open(item)"><HomeIcon name="edit" /></button>
          </div>
          <p>{{ item.protocol === "zigbee" ? "Zigbee" : "Z-Wave · Node " + item.raw.radioId }} · {{ item.raw.model || item.raw.radioId }}</p>
          <DeviceRecovery :device="item.raw" :info="recovery?.[item.id]" :loading="!recovery"
            :now="recoveryTime" :busy="busy" @refresh="refresh" />
        </article>
      </div>
    </dialog>
    <div v-if="menuOpen" class="home-overlay" @click.self="menuOpen = false">
      <nav aria-label="Home menu">
        <button class="close-menu" @click="menuOpen = false">Close ×</button>
        <strong>CORA</strong>
        <button v-if="activeDevice" @click="editor.open(activeDevice)">Edit device</button>
        <button @click="menuOpen = false; categories.open()">Home categories</button>
        <button v-if="layout.length" :disabled="savingLayout" @click="menuOpen = false; saveLayout([])">Reset category positions</button>
        <button v-if="radioDevices.length" @click="showRecovery">Device recovery</button>
        <RouterLink v-for="item in navLinks" :key="item.to" :to="item.to">{{ item.label }}</RouterLink>
        <button @click="changeUnit">Temperature · {{ unit }}</button>
        <hr>
        <p>{{ activeCount }} active</p>
        <button v-for="group in groups" :key="group.key" :aria-pressed="group === activeGroup"
          @click="selectGroup(group.key); menuOpen = false"><HomeIcon :name="group.icon" class="inline-block mr-2" />{{ group.label }} · {{ group.devices.length }}</button>
        <template v-if="activeGroup">
          <hr>
          <p>{{ activeGroup.label }}</p>
          <button v-if="activeGroup.devices.some(item => item.power)" :disabled="busy"
            @click="toggleGroup(); menuOpen = false">Toggle all {{ activeGroup.label }}</button>
          <button v-for="item in activeGroup.devices" :key="item.id" :aria-pressed="item === activeDevice"
            @click="activeDeviceId = item.id; menuOpen = false"><HomeIcon :name="item.icon" class="inline-block mr-2" />{{ item.name }}</button>
        </template>
      </nav>
    </div>
  </div>
</template>
