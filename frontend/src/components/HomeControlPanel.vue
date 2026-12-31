<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue";
import HomeIcon from "./HomeIcon.vue";
import { formatMetric, moveDeviceTo } from "../utils/deviceModel.js";
import { useDevicesStore } from "../stores/devices.js";
import { useNotice } from "../composables/useNotice.js";
import { degrees } from "../utils/home.js";

const props = defineProps({
  group: Object, device: Object, busy: Boolean,
  zone: Object, zones: Array, unit: String, alerts: Object,
});
const emit = defineEmits(["select-device", "toggle", "adjust", "change-unit", "recovery", "edit", "drag-device", "move-device"]);
const drag = ref(null);
const devices = useDevicesStore();
const notice = useNotice();
const orderDialog = ref(null);
const savingOrder = ref(false);
const orderStatus = ref("");
const heading = ref(null);

async function saveOrder(ids) {
  if (!ids || savingOrder.value) return;
  const key = props.group.key;
  savingOrder.value = true;
  orderStatus.value = "Saving…";
  try {
    await devices.saveDeviceOrder(key, ids);
    orderStatus.value = ids.length ? "Device order saved" : "Alphabetical order restored";
    if (!orderDialog.value?.open) notice.show(orderStatus.value, "success");
  } catch (err) {
    orderStatus.value = err.message || "Could not save device order";
    if (!orderDialog.value?.open) notice.show(orderStatus.value, "error");
  } finally {
    savingOrder.value = false;
  }
}

function reorder(id, destination) {
  saveOrder(moveDeviceTo(props.group.devices, id, destination));
}
let suppressClick = false;
let scrollFrame;

function startDrag(event) {
  const handle = event.target.closest("[data-move-device]");
  if (!handle || props.busy || savingOrder.value || !event.isPrimary || event.button !== 0) return;
  suppressClick = false;
  const item = props.group.devices.find(device => device.id === handle.dataset.moveDevice);
  if (!item) return;
  handle.setPointerCapture(event.pointerId);
  drag.value = { pointer: event.pointerId, item, startX: event.clientX, startY: event.clientY,
    list: orderDialog.value.open };
  window.addEventListener("keydown", escapeDrag);
}

function escapeDrag(event) {
  if (event.key === "Escape") cancelDrag();
}

// Pointer capture prevents touch scrolling. Scroll long destination lists at their edges.
function updateTarget(state) {
  cancelAnimationFrame(scrollFrame);
  const hit = document.elementFromPoint(state.x, state.y);
  const tray = hit?.closest(".device-targets, .order-list");
  if (tray) {
    const rect = tray.getBoundingClientRect();
    const speed = state.y > rect.bottom - 22 ? 4 : state.y < rect.top + 22 ? -4 : 0;
    const before = tray.scrollTop;
    tray.scrollTop += speed;
    if (before !== tray.scrollTop) scrollFrame = requestAnimationFrame(() => updateTarget(state));
  }
  const row = hit?.closest("[data-order-id]")?.dataset.orderId;
  state.destination = row !== state.item.id ? row : null;
  const target = !state.list && hit?.closest("[data-device-target]")?.dataset.deviceTarget;
  state.target = target !== state.item.category ? target : null;
}

function moveDrag(event) {
  const state = drag.value;
  if (state?.pointer !== event.pointerId) return;
  const distance = Math.hypot(event.clientX - state.startX, event.clientY - state.startY);
  if (!state.moving && distance < 9) return;
  suppressClick = true;
  state.moving = true;
  state.x = event.clientX;
  state.y = event.clientY;
  const box = heading.value.getBoundingClientRect();
  state.overHeading = state.y >= box.top && state.y <= box.bottom && state.x >= box.left && state.x <= box.right;
  updateTarget(state);
  if (distance < 22 || state.overHeading) state.target = null;
  if (!state.list) emit("drag-device", state);
}

function cancelDrag() {
  if (!drag.value) return;
  window.removeEventListener("keydown", escapeDrag);
  cancelAnimationFrame(scrollFrame);
  drag.value = null;
  emit("drag-device", null);
}
function finishDrag(event) {
  if (drag.value?.pointer !== event.pointerId) return;
  moveDrag(event);
  const { item, target, destination } = drag.value;
  cancelDrag();
  if (destination) reorder(item.id, destination);
  else if (target) emit("move-device", item, target);
}
function guardClick(event) {
  if (suppressClick && event.detail && event.target.closest("[data-move-device]")) event.stopPropagation();
}
watch(() => props.group.devices.map(item => item.id).join("|"), cancelDrag);
watch(() => props.group.key, () => orderDialog.value?.close());
onBeforeUnmount(cancelDrag);

const tabs = computed(() => props.zone
  ? props.zones.map(zone => ({ id: zone.primary.id, name: zone.primary.raw.alias || zone.name }))
  : props.group.devices);
const quickToggles = computed(() => props.zone?.actions ??
  props.group.devices.filter(item => item.id !== props.device.id && item.power).slice(0, 2));
const temperature = computed(() => props.zone?.temperature || props.device.temperature);
const readout = computed(() => {
  const device = props.device;
  const metric = temperature.value || device.setpoint;
  if (metric) return {
    value: Math.round(degrees(metric, props.unit)), unit: props.unit,
    label: !temperature.value ? "Target temperature" : props.group.key === "pool" ? "Water temperature" : "Temperature",
  };
  if (device.level) return { value: device.level.value, unit: "%", label: "Brightness" };
  if (device.metrics?.length) return { value: formatMetric(device.metrics[0]), label: device.metrics[0].label };
  if (device.power) return { value: device.power.on ? "On" : "Off", label: "Power" };
  return { value: "—", label: "No live state" };
});
const target = computed(() => {
  const { setpoint, level } = props.device;
  if (setpoint) {
    const value = degrees(setpoint, props.unit);
    return (props.unit === "°F" ? Math.round(value) : Math.round(value * 10) / 10) + props.unit;
  }
  return level ? level.value + "%" : null;
});
const status = computed(() => {
  const device = props.device;
  if (device.online === false) return ["Offline", "#ff7171"];
  if (device.raw.availability === "stale") return ["Awaiting check-in", "#ffb329"];
  if (device.raw.availability === "unknown") return ["Checking connection", "#ffb329"];
  if (device.setpoint && temperature.value) {
    return degrees(device.setpoint, "°C") > degrees(temperature.value, "°C") + .2
      ? ["Heating", "#ffb329"] : ["At temperature", "#29ed94"];
  }
  if (device.power) return device.power.on ? ["On", "#29ed94"] : ["Off", "#aab6cc"];
  return ["Reporting", "#76cdff"];
});
function actionLabel(item) {
  if (!props.zone) return item.name;
  return /jet/i.test(item.name) ? "Jets" : "Light";
}
</script>

<template>
  <section class="lens home-hub" :aria-label="group.label">
    <div ref="heading" class="home-device-heading" @pointerdown="startDrag" @pointermove="moveDrag"
      @pointerup="finishDrag" @pointercancel="cancelDrag" @lostpointercapture="cancelDrag"
      @click.capture="guardClick">
    <button class="device-handle" :data-move-device="device.id" :aria-label="'Move ' + device.name"
      title="Drag to a category or tap to edit" @click="$emit('edit', device)">
      <HomeIcon :name="device.icon" class="device-glyph" />
    </button>
    <div v-if="tabs.length > 1 && tabs.length <= 3" class="selector">
      <button v-for="item in tabs" :key="item.id" :aria-pressed="item.id === device.id"
        :data-move-device="item.id" :data-order-id="item.id" :class="{ 'order-target': drag?.destination === item.id }"
        :title="item.name + ' · Drag onto another tab or category'" @click="$emit('select-device', item.id)">{{ item.name }}</button>
    </div>
    <select v-else-if="tabs.length > 3" class="glass device-list" aria-label="Device" :value="device.id"
      @change="$emit('select-device', $event.target.value)">
      <option v-for="item in tabs" :key="item.id" :value="item.id">{{ item.name }}</option>
    </select>
    <div v-else class="single-name" :data-move-device="device.id" :title="device.name + ' · Drag to a category'">{{ device.raw.alias || zone?.name || device.name }}</div>
    <button class="home-edit" :aria-label="'Edit ' + device.name" title="Edit device" @click="$emit('edit', device)">
      <HomeIcon name="edit" />
    </button>
    <button v-if="group.devices.length > 1 || group.ordered" class="home-edit" aria-label="Reorder devices"
      title="Reorder devices" @click="orderStatus = ''; orderDialog.showModal()"><HomeIcon name="sort" /></button>
    </div>
    <dialog ref="orderDialog" class="radio-dialog home-rename" aria-label="Reorder devices"
      @click.self="orderDialog.close()" @close="cancelDrag">
      <div>
        <header><h2>Reorder devices</h2><button @click="orderDialog.close()">Done</button></header>
        <p class="mb-3 break-words">{{ group.label }} · Drag the handles or use the arrows. Changes save automatically.</p>
        <ol class="order-list" @pointerdown="startDrag" @pointermove="moveDrag" @pointerup="finishDrag"
          @pointercancel="cancelDrag" @lostpointercapture="cancelDrag">
          <li v-for="(item, index) in group.devices" :key="item.id" :data-order-id="item.id"
            :class="{ 'order-target': drag?.destination === item.id, 'order-source': drag?.moving && drag.item.id === item.id }">
            <span :data-move-device="item.id" title="Drag to reorder"><HomeIcon name="grip" /></span>
            <span class="grow break-words min-w-0">{{ item.name }}</span>
            <button :disabled="savingOrder || !index" :aria-label="'Move ' + item.name + ' up'"
              @click="reorder(item.id, group.devices[index - 1].id)">↑</button>
            <button :disabled="savingOrder || index === group.devices.length - 1" :aria-label="'Move ' + item.name + ' down'"
              @click="reorder(item.id, group.devices[index + 1].id)">↓</button>
          </li>
        </ol>
        <button class="mt-3 text-cyan-200 py-2" :disabled="!group.ordered || savingOrder" @click="saveOrder([])">Reset to alphabetical</button>
        <p role="status">{{ orderStatus }}</p>
      </div>
    </dialog>
    <slot v-if="drag?.moving && !drag.list && !drag.overHeading" name="destinations" />
    <Teleport to="body">
      <div v-if="drag?.moving && !drag.list" class="device-ghost" :style="{left: drag.x+'px', top: drag.y+'px'}">
        <HomeIcon :name="drag.item.icon" /><span>{{ drag.item.name }}</span>
      </div>
    </Teleport>
    <slot v-if="alerts[device.id]" name="recovery" />
    <template v-else>
    <div class="reading" :class="{long: String(readout.value).length > 4}">
      {{ readout.value }}<button v-if="temperature || device.setpoint" title="Switch temperature units"
        @click="$emit('change-unit')">{{ readout.unit }}</button><span v-else>{{ readout.unit }}</span>
    </div>
    <div class="metric-label">{{ readout.label }}</div>
    <div v-if="target" class="adjust">
      <button class="glass" aria-label="Decrease" :disabled="busy" @click="$emit('adjust', -1)"><HomeIcon name="minus" /></button>
      <div class="glass">Set to <b>{{ target }}</b></div>
      <button class="glass" aria-label="Increase" :disabled="busy" @click="$emit('adjust', 1)"><HomeIcon name="plus" /></button>
    </div>
    <button v-else-if="device.power" class="glass main-power" :disabled="busy" @click="$emit('toggle', device)">
      <HomeIcon name="power" />{{ device.power.on ? "Turn off" : "Turn on" }}
    </button>
    <div class="home-status"><i class="signal" :style="{background: status[1]}"></i>{{ status[0] }}</div>
    <div v-if="quickToggles.length" class="quick-actions">
      <button v-for="item in quickToggles" :key="item.id" class="glass" :title="item.name"
        :aria-pressed="alerts[item.id] ? undefined : item.power.on" :disabled="busy"
        @click="alerts[item.id] ? $emit('recovery') : $emit('toggle', item)">
        <HomeIcon :name="item.raw.homeIcon || (zone ? (actionLabel(item) === 'Jets' ? 'jets' : 'sun') : item.icon)" />
        <span>{{ item.raw.alias || actionLabel(item) }}</span>
        <b v-if="alerts[item.id]" class="radio-offline">Check</b>
        <b v-else>{{ item.power.on ? "On" : "Off" }}</b>
      </button>
    </div>
    </template>
  </section>
</template>
