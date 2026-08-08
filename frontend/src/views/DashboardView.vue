<script setup>
import { computed, onMounted, ref } from "vue";
import BaseButton from "../components/BaseButton.vue";
import CardBox from "../components/CardBox.vue";
import DashboardWidget from "../components/DashboardWidget.vue";
import { DASHBOARD_WIDGET_LIBRARY, useDashboardsStore } from "../stores/dashboards.js";
import { useDevicesStore } from "../stores/devices.js";
import { useRulesStore } from "../stores/rules.js";

const devices = useDevicesStore();
const rules = useRulesStore();
const dashboards = useDashboardsStore();

const editMode = ref(false);
const newAreaName = ref("");
const widgetTypeToAdd = ref(DASHBOARD_WIDGET_LIBRARY[0].type);
const draggedIndex = ref(null);

const areaNameList = computed(() => dashboards.areaNames);
const selectedArea = computed({
  get: () => dashboards.currentArea,
  set: (value) => dashboards.setCurrentArea(value),
});
const widgets = computed(() => dashboards.currentWidgets);

onMounted(async () => {
  await Promise.allSettled([rules.fetchAll(), dashboards.load()]);
});

function createArea() {
  const next = newAreaName.value.trim().toLowerCase().replace(/\s+/g, "-");
  if (!next) return;
  dashboards.addArea(next);
  newAreaName.value = "";
}

function renameCurrentArea() {
  if (selectedArea.value === "overview") return;
  const next = window.prompt("Rename area", selectedArea.value);
  if (!next) return;
  dashboards.renameArea(selectedArea.value, next.trim().toLowerCase().replace(/\s+/g, "-"));
}

function removeCurrentArea() {
  if (selectedArea.value === "overview") return;
  if (!window.confirm(`Remove area '${selectedArea.value}'?`)) return;
  dashboards.removeArea(selectedArea.value);
}

function addWidget() {
  dashboards.addWidget(selectedArea.value, widgetTypeToAdd.value);
}

function removeWidget(widgetId) {
  dashboards.removeWidget(selectedArea.value, widgetId);
}

function startDrag(index) {
  draggedIndex.value = index;
}

function dropOn(index) {
  if (draggedIndex.value == null) return;
  dashboards.moveWidget(selectedArea.value, draggedIndex.value, index);
  draggedIndex.value = null;
}

async function saveLayout() {
  await dashboards.save();
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-2xl font-semibold text-gray-800 dark:text-gray-100">Dashboard</h1>
      <div class="flex items-center gap-2">
        <BaseButton variant="ghost" @click="editMode = !editMode">{{ editMode ? "Done" : "Customize" }}</BaseButton>
        <BaseButton :disabled="dashboards.loading" @click="saveLayout">Save layout</BaseButton>
      </div>
    </div>

    <CardBox title="Area layout">
      <div class="flex flex-wrap items-center gap-2 mb-3">
        <select v-model="selectedArea" class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm">
          <option v-for="area in areaNameList" :key="area" :value="area">{{ area }}</option>
        </select>
        <BaseButton variant="ghost" :disabled="!editMode || selectedArea === 'overview'" @click="renameCurrentArea">Rename</BaseButton>
        <BaseButton variant="danger" :disabled="!editMode || selectedArea === 'overview'" @click="removeCurrentArea">Delete area</BaseButton>
      </div>

      <div v-if="editMode" class="flex flex-wrap items-center gap-2 mb-3">
        <input
          v-model="newAreaName"
          placeholder="Add area (e.g. kitchen)"
          class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm"
        />
        <BaseButton variant="ghost" @click="createArea">Add area</BaseButton>
      </div>

      <div v-if="editMode" class="flex flex-wrap items-center gap-2">
        <select v-model="widgetTypeToAdd" class="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm">
          <option v-for="entry in DASHBOARD_WIDGET_LIBRARY" :key="entry.type" :value="entry.type">{{ entry.label }}</option>
        </select>
        <BaseButton variant="ghost" @click="addWidget">Add widget</BaseButton>
      </div>
    </CardBox>

    <div v-if="dashboards.error" class="text-sm text-red-500">{{ dashboards.error }}</div>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div
        v-for="(widget, index) in widgets"
        :key="widget.id"
        draggable="true"
        class="relative"
        @dragstart="startDrag(index)"
        @dragover.prevent
        @drop="dropOn(index)"
      >
        <div v-if="editMode" class="absolute top-2 right-2 z-10 flex gap-1">
          <BaseButton variant="danger" @click="removeWidget(widget.id)">Remove</BaseButton>
        </div>
        <DashboardWidget :widget="widget" :devices="devices" :rules="rules" />
      </div>
    </div>

    <div v-if="widgets.length === 0" class="text-sm text-gray-400">No widgets in this area yet. Add one in customize mode.</div>
  </div>
</template>
