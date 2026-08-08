import { mkdir, readFile, rename, writeFile } from "fs/promises";
import { randomUUID } from "crypto";
import path from "path";

let rulesFile = path.resolve(process.cwd(), "data", "rules.json");
let mutationQueue = Promise.resolve();
let rulesRepository = null;

export function configureRulesPath(filePath) {
  rulesFile = filePath;
}

export function configureRulesRepository(repository) {
  rulesRepository = repository || null;
}

async function readRules() {
  try {
    const raw = await readFile(rulesFile, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("rules file must contain an array");
    return parsed;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw new Error(`Cannot read rules from ${rulesFile}: ${error.message}`);
  }
}

export async function readRulesFileForMigration() {
  return readRules();
}

async function writeRules(rules) {
  await mkdir(path.dirname(rulesFile), { recursive: true });
  const temporaryPath = `${rulesFile}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(rules, null, 2)}\n`, "utf8");
  await rename(temporaryPath, rulesFile);
}

function mutateRules(operation) {
  const result = mutationQueue.then(operation, operation);
  mutationQueue = result.catch(() => {});
  return result;
}

export function validateRule(rule) {
  if (!rule || typeof rule !== "object" || Array.isArray(rule)) throw new TypeError("rule must be an object");
  if (typeof rule.name !== "string" || !rule.name.trim()) throw new TypeError("rule.name is required");
  const trigger = rule.trigger;
  if (!trigger || !["zigbee", "zwave", "mqtt", "matter", "ble"].includes(trigger.protocol)) {
    throw new TypeError("rule.trigger.protocol must be zigbee, zwave, mqtt, matter, or ble");
  }
  if (typeof trigger.device !== "string" || !trigger.device) throw new TypeError("rule.trigger.device is required");
  if (trigger.protocol === "mqtt" && !trigger.device.startsWith("mqtt:")) {
    trigger.device = `mqtt:${trigger.device}`;
  }
  if (trigger.protocol === "zwave" && (typeof trigger.path !== "string" || !trigger.path)) {
    throw new TypeError("Z-Wave triggers require a value path");
  }
  if (!["==", "!=", ">", "<", ">=", "<=", "changed"].includes(trigger.operator)) {
    throw new TypeError("rule.trigger.operator is invalid");
  }
  if (!Array.isArray(rule.actions) || rule.actions.length === 0) throw new TypeError("rule.actions must not be empty");
  for (const action of rule.actions) {
    if (!action || !["zigbee", "zwave", "mqtt", "matter", "ble"].includes(action.protocol)) {
      throw new TypeError("each action requires a valid protocol");
    }
    if (action.protocol !== "mqtt" && (typeof action.device !== "string" || !action.device)) {
      throw new TypeError("each non-MQTT action requires a device");
    }
    if (action.protocol === "zigbee" && (!action.payload || typeof action.payload !== "object" || Array.isArray(action.payload))) {
      throw new TypeError("Zigbee actions require an object payload");
    }
    if (
      ["matter", "ble"].includes(action.protocol) &&
      (!action.payload || typeof action.payload !== "object" || Array.isArray(action.payload))
    ) {
      throw new TypeError("Matter and BLE actions require an object payload");
    }
    if (
      action.protocol === "zwave" &&
      (!action.valueId ||
        !Number.isInteger(Number(action.valueId.commandClass)) ||
        action.valueId.property == null ||
        !("value" in action))
    ) {
      throw new TypeError("Z-Wave actions require valueId and value");
    }
    if (action.protocol === "mqtt") {
      const hasTopic = typeof action.topic === "string" && action.topic.trim();
      const hasDeviceTopic = typeof action.device === "string" && action.device.startsWith("mqtt:");
      if (!hasTopic && !hasDeviceTopic) {
        throw new TypeError("MQTT actions require action.topic or an mqtt:<topic> action.device");
      }
      if (!hasTopic && hasDeviceTopic) action.topic = action.device.slice(5);
      if (hasTopic) action.topic = action.topic.trim();
      if (!action.device && action.topic) action.device = `mqtt:${action.topic}`;
    }
  }
  return rule;
}

export async function listRules() {
  if (rulesRepository?.list) return rulesRepository.list();
  return readRules();
}

export async function createRule(rule) {
  validateRule(rule);
  if (rulesRepository?.create) {
    const newRule = { ...rule, id: randomUUID(), enabled: rule.enabled ?? true };
    return rulesRepository.create(newRule);
  }
  return mutateRules(async () => {
    const rules = await readRules();
    const newRule = { ...rule, id: randomUUID(), enabled: rule.enabled ?? true };
    rules.push(newRule);
    await writeRules(rules);
    return newRule;
  });
}

export async function updateRule(id, updates) {
  if (rulesRepository?.update) {
    const existingRules = await rulesRepository.list();
    const existing = existingRules.find((rule) => rule.id === id);
    if (!existing) return null;
    const candidate = { ...existing, ...updates, id };
    validateRule(candidate);
    return rulesRepository.update(id, candidate);
  }
  return mutateRules(async () => {
    const rules = await readRules();
    const idx = rules.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    rules[idx] = { ...rules[idx], ...updates, id };
    validateRule(rules[idx]);
    await writeRules(rules);
    return rules[idx];
  });
}

export async function deleteRule(id) {
  if (rulesRepository?.remove) return rulesRepository.remove(id);
  return mutateRules(async () => {
    const rules = await readRules();
    const next = rules.filter((r) => r.id !== id);
    if (next.length === rules.length) return false;
    await writeRules(next);
    return true;
  });
}
