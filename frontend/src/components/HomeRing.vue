<script setup>
import { computed, ref, watch } from "vue";
import HomeIcon from "./HomeIcon.vue";
import { ringSlots, swapSlots } from "../utils/home.js";

const props = defineProps({
  groups: Array, selected: Object, layout: Array, saving: Boolean, summary: Function, deviceTarget: String,
});
const emit = defineEmits(["select", "move"]);
const slots = computed(() => ringSlots(props.groups, props.selected, props.layout));
const drag = ref(null);
let suppressClick = false;

// A live regroup or a layout change on another screen invalidates the drop targets.
watch(() => slots.value.map(slot => slot.group?.key).join("|"), () => drag.value = null);

function start(event, index) {
  if (!event.isPrimary || event.button !== 0 || drag.value || props.saving) return;
  suppressClick = false;
  event.currentTarget.setPointerCapture(event.pointerId);
  drag.value = { id: event.pointerId, index, x: event.clientX, y: event.clientY, target: null };
}

function move(event) {
  const state = drag.value;
  if (!state || state.id !== event.pointerId) return;
  const dx = event.clientX - state.x;
  const dy = event.clientY - state.y;
  if (!state.moving && Math.hypot(dx, dy) < 8) return;
  suppressClick = true;
  state.moving = true;
  state.offset = dx + "px " + dy + "px";
  state.target = null;
  for (const el of event.currentTarget.parentElement.querySelectorAll("[data-home-slot]")) {
    const index = Number(el.dataset.homeSlot);
    if (index === state.index) continue;
    const box = el.getBoundingClientRect();
    if (box.width && event.clientX >= box.left && event.clientX <= box.right &&
        event.clientY >= box.top && event.clientY <= box.bottom) {
      state.target = index;
      break;
    }
  }
}

function finish(event) {
  const state = drag.value;
  if (state?.id !== event.pointerId) return;
  move(event);
  drag.value = null;
  if (state.target !== null) emit("move", swapSlots(slots.value, state.index, state.target, props.layout));
}

function step(event, index) {
  const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2 }[event.key];
  if (!delta || props.saving || drag.value) return;
  event.preventDefault();
  const next = (index + delta + slots.value.length) % slots.value.length;
  emit("move", swapSlots(slots.value, index, next, props.layout));
}
</script>

<template>
  <template v-for="{ group, x, y, index } in slots" :key="group?.key || index">
    <button v-if="group" class="lens category" :data-home-slot="index" :data-device-target="group.key"
      :class="{ 'category-moving': drag?.moving && drag.index === index, 'category-target': drag?.target === index || deviceTarget === group.key }"
      :style="{left: x+'%', top: y+'%', translate: drag?.index === index ? drag.offset : undefined}"
      :aria-pressed="group === selected" :title="group.label + ' · Drag to move or use Alt + arrow keys'"
      @pointerdown="start($event, index)" @pointermove="move" @pointerup="finish"
      @pointercancel="drag = null" @lostpointercapture="drag = null" @keydown.esc="drag = null"
      @keydown.alt="step($event, index)" @contextmenu.prevent
      @click="(!suppressClick || !$event.detail) && emit('select', group.key)">
      <HomeIcon :name="!group.key.startsWith('custom-') && group.devices.length === 1 && group.devices[0].raw.homeIcon
        ? group.devices[0].icon : group.key === 'solar' ? 'sun' : group.icon" />
      <span>{{ group.label }}</span>
      <small v-if="summary(group.devices)" class="category-alert"
        :class="{ 'radio-offline': summary(group.devices).includes('offline') }">{{ summary(group.devices) }}</small>
    </button>
    <div v-else class="lens category category-space" :data-home-slot="index" aria-hidden="true"
      :class="{ 'category-target': drag?.target === index, available: drag?.moving }"
      :style="{left: x+'%', top: y+'%'}"><span>+</span></div>
  </template>
</template>
