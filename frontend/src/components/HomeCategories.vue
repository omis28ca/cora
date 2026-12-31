<script setup>
import { ref } from "vue";
import { useDevicesStore } from "../stores/devices.js";
import HomeIcon from "./HomeIcon.vue";
import HomeIconPicker from "./HomeIconPicker.vue";

const devices = useDevicesStore();
const emit = defineEmits(["created"]);
const dialog = ref(null);
const mode = ref("list");
const key = ref("");
const label = ref("");
const icon = ref("chip");
const error = ref("");
const saving = ref(false);
const inline = ref(false);
const count = id => Object.values(devices.devices).filter(item => item.homeCategory === id).length;

function edit(item) {
  key.value = item?.key || "";
  label.value = item?.label || "";
  icon.value = item?.icon || "chip";
  error.value = "";
  mode.value = "edit";
}

function open(create = false) {
  inline.value = create;
  if (create) edit();
  else mode.value = "list";
  dialog.value.showModal();
}
defineExpose({ open });

async function save(remove = false) {
  if (saving.value) return;
  saving.value = true;
  error.value = "";
  try {
    const category = await devices.saveHomeCategory(key.value, remove ? undefined : { label: label.value, icon: icon.value });
    if (inline.value) {
      emit("created", category.key);
      dialog.value.close();
    } else mode.value = "list";
  } catch (err) {
    error.value = err.message || "Could not update category.";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <dialog ref="dialog" class="radio-dialog home-rename" aria-label="Home categories"
    @keydown.esc.stop @cancel="saving && $event.preventDefault()" @click.self="!saving && dialog.close()">
    <div v-if="mode === 'list'">
      <header><h2>Home categories</h2><button @click="dialog.close()">Close ×</button></header>
      <p class="my-3">Use the pencil beside a device to assign it. Categories appear on Home once they have a device.</p>
      <button v-for="item in devices.homeCategories" :key="item.key" @click="edit(item)"
        :aria-label="'Edit category ' + item.label" class="w-full flex items-center gap-3 border-b border-sky-200/20 py-3 text-left">
        <HomeIcon :name="item.icon" class="text-cyan-200 shrink-0" />
        <span class="grow break-all">{{ item.label }}</span>
        <span class="text-sky-200">{{ count(item.key) }}</span><HomeIcon name="edit" />
      </button>
      <button class="mt-4 text-cyan-200 py-2" @click="edit()">+ New category</button>
    </div>
    <div v-else>
      <header>
        <h2>{{ key ? "Edit category" : "New category" }}</h2>
        <HomeIcon :name="icon" :size="36" class="text-cyan-200" />
      </header>
      <form class="mt-4" @submit.prevent="save()">
        <label>Category name
          <input v-model="label" required maxlength="32" :disabled="saving" placeholder="e.g. Living room"
            class="block w-full mt-2 rounded-xl border border-sky-200/50 bg-black/20 p-3 select-text">
        </label>
        <HomeIconPicker v-model="icon" label="Category icon" :disabled="saving" />
        <p v-if="inline" class="mt-3">After creating the category, save the device to move it here.</p>
        <p v-if="key && count(key)" class="mt-3">Move all devices out of this category before deleting it.</p>
        <div v-if="error" role="alert" class="mt-3 text-red-300">{{ error }}</div>
        <div class="flex flex-wrap items-center justify-end gap-3 mt-5">
          <button v-if="key && !count(key)" type="button" class="mr-auto text-red-300" :disabled="saving" @click="save(true)">Delete empty category</button>
          <button type="button" :disabled="saving" @click="inline ? dialog.close() : mode = 'list'">Cancel</button>
          <button type="submit" class="rounded-xl bg-cyan-300 text-slate-950 font-semibold px-4 py-2.5"
            :disabled="saving || !label.trim()">{{ key ? "Save" : "Create category" }}</button>
        </div>
      </form>
    </div>
  </dialog>
</template>
