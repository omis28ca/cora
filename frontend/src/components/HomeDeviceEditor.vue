<script setup>
import { computed, ref, nextTick } from "vue";
import { useDevicesStore } from "../stores/devices.js";
import { CATEGORY_DEFS, CATEGORY_MAP, describeDevice } from "../utils/deviceModel.js";
import HomeIconPicker from "./HomeIconPicker.vue";
import HomeIcon from "./HomeIcon.vue";

const emit = defineEmits(["saved", "create-category"]);
const devices = useDevicesStore();
const dialog = ref(null);
const target = ref(null);
const draft = ref("");
const category = ref("");
const icon = ref("");
const error = ref("");
const saving = ref(false);
const resetName = ref(false);
const alias = computed(() => {
  if (resetName.value) return null;
  return draft.value.trim() === target.value.name ? target.value.raw.alias || null : draft.value.trim();
});
const automatic = computed(() => {
  const device = target.value.raw;
  return describeDevice({ ...device, name: alias.value || device.discoveredName, alias: alias.value, homeCategory: null }).category;
});
const categories = computed(() => [...CATEGORY_DEFS, ...devices.homeCategories]);
const selected = computed(() => categories.value.find(item => item.key === category.value) || CATEGORY_MAP[automatic.value]);
const changed = computed(() => alias.value !== (target.value.raw.alias || null) ||
  category.value !== (target.value.raw.homeCategory || "") || icon.value !== (target.value.raw.homeIcon || ""));

async function open(item) {
  target.value = item;
  draft.value = item.name;
  resetName.value = false;
  category.value = item.raw.homeCategory || "";
  icon.value = item.raw.homeIcon || "";
  error.value = "";
  await nextTick();
  dialog.value.showModal();
}
defineExpose({ open, selectCategory: key => category.value = key });

async function save(name) {
  if (saving.value || name === "") return;
  saving.value = true;
  error.value = "";
  const id = target.value.id;
  try {
    await devices.setDeviceDisplay(id, { alias: name, homeCategory: category.value || null, homeIcon: icon.value || null });
    dialog.value.close();
    emit("saved", id);
  } catch (err) {
    error.value = err.message || "Could not save device settings. Try again.";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <dialog ref="dialog" class="radio-dialog home-rename" aria-labelledby="edit-heading"
    @keydown.esc.stop @cancel="saving && $event.preventDefault()" @click.self="!saving && dialog.close()">
    <div v-if="target">
      <header>
        <div>
          <h2 id="edit-heading">Edit device</h2>
          <p class="mt-1 break-all">{{ target.raw.model || target.raw.discoveredName }} · {{ target.id }}</p>
        </div>
        <HomeIcon :name="icon || selected.icon" :size="36" class="text-cyan-200 shrink-0" />
      </header>
      <form class="mt-5" @submit.prevent="save(alias)">
        <label for="home-device-name">Device name</label>
        <input id="home-device-name" v-model="draft" @input="resetName = false" required maxlength="120" autocomplete="off"
          :disabled="saving" class="block w-full mt-2 mb-2 rounded-xl border border-sky-200/50 bg-black/20 p-3 select-text">
        <p>Shown across CORA and in future notifications.</p>
        <div class="flex flex-wrap items-center justify-between mt-4">
          <label for="home-category">Home category</label>
          <button type="button" class="text-sm text-cyan-200 py-1" :disabled="saving" @click="emit('create-category')">+ New category</button>
        </div>
        <select id="home-category" autofocus v-model="category" :disabled="saving" class="block w-full mt-2 rounded-xl border border-sky-200/50 bg-slate-900 p-3">
          <option value="">Automatic · {{ CATEGORY_MAP[automatic].label }}</option>
          <option v-for="group in categories" :key="group.key" :value="group.key">{{ group.label }}</option>
        </select>
        <HomeIconPicker v-model="icon" label="Device icon" :disabled="saving">
          <button type="button" class="text-sm text-sky-200 py-2" :disabled="!icon" @click="icon = ''">Use category icon</button>
        </HomeIconPicker>
        <div v-if="error" role="alert" class="mt-3 text-red-300">{{ error }}</div>
        <div class="flex flex-wrap items-center justify-end gap-3 mt-3">
          <button v-if="target.raw.alias" type="button" class="mr-auto text-sky-200 py-2" :disabled="saving || resetName" @click="draft = target.raw.discoveredName || target.raw.id; resetName = true">Use original name</button>
          <button type="button" class="py-2" :disabled="saving" @click="dialog.close()">Cancel</button>
          <button class="rounded-xl bg-cyan-300 text-slate-950 font-semibold px-4 py-2.5" type="submit"
            :disabled="saving || !draft.trim() || !changed">{{ saving ? "Saving…" : "Save" }}</button>
        </div>
      </form>
    </div>
  </dialog>
</template>
