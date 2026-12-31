<script setup>
import { DEVICE_ICONS } from "../utils/deviceModel.js";
import HomeIcon from "./HomeIcon.vue";

const icon = defineModel();
defineProps({ label: String, disabled: Boolean });
</script>

<template>
  <fieldset class="mt-4" :disabled="disabled">
    <legend>{{ label }} <span class="text-sky-200">· {{ icon ? DEVICE_ICONS[icon] : "Automatic" }}</span></legend>
    <div class="icon-picker">
      <button v-for="(name, key) in DEVICE_ICONS" :key="key" type="button" :aria-label="name"
        :title="name" :aria-pressed="key === icon" @click="icon = key">
        <HomeIcon :name="key" />
      </button>
    </div>
    <slot />
  </fieldset>
</template>
