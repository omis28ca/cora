<script setup>
import { onMounted, ref } from "vue";
import { useRulesStore } from "../stores/rules.js";
import { useDevicesStore } from "../stores/devices.js";
import CardBox from "../components/CardBox.vue";
import BaseButton from "../components/BaseButton.vue";
import RuleForm from "../components/RuleForm.vue";
import AppNotice from "../components/AppNotice.vue";
import { useNotice } from "../composables/useNotice.js";

const rules = useRulesStore();
const devices = useDevicesStore();
const { show: showNotice } = useNotice();
const showForm = ref(false);
const editingRule = ref(null);

onMounted(() => rules.fetchAll().catch(() => {}));

function openCreate() {
  editingRule.value = null;
  showForm.value = true;
}

function openEdit(rule) {
  editingRule.value = rule;
  showForm.value = true;
}

async function handleSave(rule) {
  try {
    if (editingRule.value) {
      await rules.update(editingRule.value.id, rule);
      showNotice("Rule updated", "success");
    } else {
      await rules.create(rule);
      showNotice("Rule created", "success");
    }
    showForm.value = false;
  } catch {
    // The store exposes the validation or transport message below.
  }
}

function toggleEnabled(rule) {
  rules.update(rule.id, { enabled: !rule.enabled })
    .then(() => showNotice(rule.enabled ? "Rule disabled" : "Rule enabled", "success"))
    .catch(() => {});
}

function removeRule(id) {
  rules.remove(id)
    .then(() => showNotice("Rule deleted", "success"))
    .catch(() => {});
}

function describeTrigger(t) {
  const name = devices.devices[t.device]?.name || t.device;
  const point = t.path ? `${name}.${t.path}` : name;
  return `${point} ${t.operator} ${JSON.stringify(t.value)}`;
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between">
      <h1 class="text-2xl font-semibold text-gray-800 dark:text-gray-100">Rules</h1>
      <BaseButton v-if="!showForm" @click="openCreate">+ New rule</BaseButton>
    </div>

    <AppNotice v-if="rules.error" tone="error">
      {{ rules.error }}
    </AppNotice>

    <CardBox v-if="showForm" :title="editingRule ? 'Edit rule' : 'New rule'">
      <RuleForm :initial="editingRule" @save="handleSave" @cancel="showForm = false" />
    </CardBox>

    <CardBox v-if="!showForm" title="All rules">
      <div v-if="rules.rules.length === 0" class="text-sm text-gray-400">
        No rules yet. Automations fire when a matching state change arrives directly from a
        Zigbee, Z-Wave, MQTT, Matter, or BLE event.
      </div>
      <ul v-else class="divide-y divide-gray-100 dark:divide-gray-700">
        <li
          v-for="rule in rules.rules"
          :key="rule.id"
          class="py-3 flex items-center justify-between gap-4"
        >
          <div>
            <p class="font-medium text-gray-700 dark:text-gray-200">{{ rule.name }}</p>
            <p class="text-xs text-gray-400 font-mono">
              when {{ describeTrigger(rule.trigger) }} → {{ rule.actions.length }} action(s)
            </p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <label class="flex items-center gap-1.5 text-xs text-gray-500">
              <input
                type="checkbox"
                :checked="rule.enabled"
                @change="toggleEnabled(rule)"
              />
              Enabled
            </label>
            <BaseButton variant="ghost" @click="openEdit(rule)">Edit</BaseButton>
            <BaseButton variant="danger" @click="removeRule(rule.id)">Delete</BaseButton>
          </div>
        </li>
      </ul>
    </CardBox>
  </div>
</template>
