import { toJsonSafe } from "../utils/json.js";

const devices = new Map();
const controllers = new Map([
  ["zigbee", { protocol: "zigbee", status: "stopped", operation: null }],
  ["zwave", { protocol: "zwave", status: "stopped", operation: null }],
  ["mqtt", { protocol: "mqtt", status: "stopped", operation: null, subscriptions: [] }],
  ["matter", { protocol: "matter", status: "stopped", operation: null }],
  ["ble", { protocol: "ble", status: "stopped", operation: null }],
]);
const listeners = new Set();
let persistence = {
  saveSnapshot: null,
  appendEvent: null,
};

function normalizeAlias(value) {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function normalizeText(value) {
  if (typeof value !== "string") return "";
  return value.trim();
}

function normalizeDevice(device, { previous } = {}) {
  const priorAlias = normalizeAlias(previous?.alias);
  const aliasFromRecord = Object.prototype.hasOwnProperty.call(device, "alias")
    ? normalizeAlias(device.alias)
    : priorAlias;
  const candidateName = normalizeText(device.name);
  const discoveredName =
    normalizeText(device.discoveredName) ||
    normalizeText(previous?.discoveredName) ||
    (candidateName && candidateName !== aliasFromRecord ? candidateName : "") ||
    normalizeText(previous?.name) ||
    device.id;
  const alias =
    Object.prototype.hasOwnProperty.call(device, "alias")
      ? normalizeAlias(device.alias)
      : normalizeAlias(previous?.alias);
  return {
    ...device,
    discoveredName,
    alias,
    name: alias || discoveredName,
  };
}

function persistSnapshot() {
  if (!persistence.saveSnapshot) return;
  try {
    persistence.saveSnapshot(getSnapshot());
  } catch (error) {
    console.error("[devices] snapshot persistence failed:", error);
  }
}

function emit(event) {
  const safeEvent = toJsonSafe({ timestamp: Date.now(), ...event });
  for (const listener of listeners) {
    try {
      listener(safeEvent);
    } catch (error) {
      console.error("[devices] state listener failed:", error);
    }
  }
  if (persistence.appendEvent) {
    try {
      persistence.appendEvent(safeEvent);
    } catch (error) {
      console.error("[devices] event persistence failed:", error);
    }
  }
  return safeEvent;
}

export function configureDevicePersistence(options = {}) {
  persistence = {
    saveSnapshot: typeof options.saveSnapshot === "function" ? options.saveSnapshot : null,
    appendEvent: typeof options.appendEvent === "function" ? options.appendEvent : null,
  };
}

export function onDeviceEvent(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function recordRecovery(protocol, device, source, action, outcome, startedAt) {
  emit({
    type: "recovery", protocol, device, name: devices.get(device)?.name || device,
    source, action, outcome, startedAt, durationMs: Math.max(0, Date.now() - startedAt),
  });
}

// Preserve the last confirmed state across startup, interviews and normal
// sleep. Neither unknown nor asleep is evidence of an outage.
function availabilityOf(device) {
  switch (device?.availability) {
    case "dead":
    case "offline": return "offline";
    case "stale": return "stale";
    case "online": return "online";
    default: return device?.lastAvailability;
  }
}

export function makeDeviceId(protocol, radioId) {
  return `${protocol}:${radioId}`;
}

export function valueIdToKey(valueId) {
  const tuple = [
    Number(valueId.endpoint ?? 0),
    Number(valueId.commandClass),
    valueId.property,
    valueId.propertyKey ?? null,
  ];
  return Buffer.from(JSON.stringify(tuple)).toString("base64url");
}

export function setControllerState(protocol, patch) {
  const previous = controllers.get(protocol) || { protocol };
  const next = { ...previous, ...toJsonSafe(patch), protocol, _lastUpdated: Date.now() };
  controllers.set(protocol, next);
  emit({ type: "controller", protocol, controller: next });
  persistSnapshot();
  return next;
}

export function upsertDevice(protocol, radioId, patch = {}, { emitEvent = true } = {}) {
  const id = makeDeviceId(protocol, radioId);
  const previous = devices.get(id);
  const safePatch = toJsonSafe(patch);
  const next = {
    id,
    protocol,
    radioId: String(radioId),
    name: previous?.name || id,
    state: previous?.state || {},
    values: previous?.values || {},
    ...previous,
    ...safePatch,
    _lastUpdated: Date.now(),
  };
  if (safePatch.state) next.state = { ...(previous?.state || {}), ...safePatch.state };
  if (safePatch.values) next.values = { ...(previous?.values || {}), ...safePatch.values };
  if (normalizeText(safePatch.name)) next.discoveredName = normalizeText(safePatch.name);
  else if (!normalizeText(next.discoveredName)) next.discoveredName = normalizeText(previous?.discoveredName) || id;
  const normalized = normalizeDevice(next, { previous });
  const radio = protocol === "zigbee" || protocol === "zwave";
  const before = availabilityOf(previous);
  if (radio) normalized.lastAvailability = availabilityOf(normalized) || before;
  devices.set(id, normalized);
  if (emitEvent) emit({ type: previous ? "device" : "device-added", protocol, device: id, data: normalized });
  if (radio && before && before !== normalized.lastAvailability &&
      String(controllers.get(protocol)?.ownNodeId) !== normalized.radioId) {
    emit({
      type: "availability", protocol, device: id, name: normalized.name, model: normalized.model,
      previous: before, availability: normalized.lastAvailability, lastSeen: normalized.lastSeen,
    });
  }
  persistSnapshot();
  return normalized;
}

export function setDeviceAlias(deviceId, alias, display = {}) {
  const current = devices.get(deviceId);
  if (!current) return null;
  const updated = upsertDevice(current.protocol, current.radioId, { ...display, alias }, { emitEvent: true });
  return updated;
}

export function updateDeviceState(protocol, radioId, patch) {
  const id = makeDeviceId(protocol, radioId);
  const previousDevice = devices.get(id);
  const previousState = previousDevice?.state || {};
  const next = upsertDevice(protocol, radioId, { state: patch }, { emitEvent: false });
  emit({
    type: "state",
    protocol,
    device: id,
    state: next.state,
    previous: previousState,
    changed: Object.keys(patch),
  });
  return next;
}

export function updateZwaveValue(nodeId, valueId, value, metadata = {}) {
  const radioId = String(nodeId);
  const id = makeDeviceId("zwave", radioId);
  const valueKey = valueIdToKey(valueId);
  const previousDevice = devices.get(id);
  const previousEntry = previousDevice?.values?.[valueKey];
  const entry = toJsonSafe({
    key: valueKey,
    valueId: {
      commandClass: Number(valueId.commandClass),
      endpoint: Number(valueId.endpoint ?? 0),
      property: valueId.property,
      ...(valueId.propertyKey != null ? { propertyKey: valueId.propertyKey } : {}),
    },
    commandClassName: valueId.commandClassName,
    propertyName: valueId.propertyName,
    propertyKeyName: valueId.propertyKeyName,
    metadata,
    value,
    _lastUpdated: Date.now(),
  });
  const next = upsertDevice("zwave", radioId, { values: { [valueKey]: entry } }, { emitEvent: false });
  emit({
    type: "state",
    protocol: "zwave",
    device: id,
    path: valueKey,
    value: entry.value,
    previousValue: previousEntry?.value,
    state: next,
  });
  return entry;
}

export function updateMqttState(topic, payload, metadata = {}) {
  const radioId = String(topic);
  const id = makeDeviceId("mqtt", radioId);
  const previousDevice = devices.get(id);
  const previousState = previousDevice?.state || {};
  const next = upsertDevice(
    "mqtt",
    radioId,
    {
      name: previousDevice?.discoveredName || `MQTT ${radioId}`,
      state: {
        topic: radioId,
        payload,
        raw: metadata.raw,
        qos: metadata.qos,
        retain: metadata.retain,
      },
    },
    { emitEvent: false }
  );
  emit({
    type: "state",
    protocol: "mqtt",
    device: id,
    state: next.state,
    previous: previousState,
    value: next.state.payload,
    previousValue: previousState.payload,
    changed: ["payload"],
  });
  return next;
}

function updateProtocolState(protocol, radioId, patch, metadata = {}) {
  const id = makeDeviceId(protocol, radioId);
  const previousDevice = devices.get(id);
  const previousState = previousDevice?.state || {};
  const next = upsertDevice(protocol, radioId, { state: patch }, { emitEvent: false });
  emit({
    type: "state",
    protocol,
    device: id,
    state: next.state,
    previous: previousState,
    value: next.state,
    previousValue: previousState,
    changed: Object.keys(patch || {}),
    metadata: toJsonSafe(metadata),
  });
  return next;
}

export function updateMatterState(deviceId, patch, metadata = {}) {
  return updateProtocolState("matter", String(deviceId), patch, metadata);
}

export function updateBleState(deviceId, patch, metadata = {}) {
  return updateProtocolState("ble", String(deviceId), patch, metadata);
}

export function removeZwaveValue(nodeId, valueId) {
  const id = makeDeviceId("zwave", String(nodeId));
  const valueKey = valueIdToKey(valueId);
  const device = devices.get(id);
  if (!device?.values?.[valueKey]) return false;
  const values = { ...device.values };
  const previous = values[valueKey];
  delete values[valueKey];
  devices.set(id, { ...device, values, _lastUpdated: Date.now() });
  emit({
    type: "value-removed",
    protocol: "zwave",
    device: id,
    path: valueKey,
    previousValue: previous.value,
  });
  return true;
}

export function removeDevice(protocol, radioId) {
  const id = makeDeviceId(protocol, radioId);
  const previous = devices.get(id);
  if (!previous) return false;
  devices.delete(id);
  emit({ type: "device-removed", protocol, device: id, data: previous });
  persistSnapshot();
  return true;
}

export function reconcileDevices(protocol, activeRadioIds) {
  const active = new Set([...activeRadioIds].map(String));
  for (const device of listDevices(protocol)) {
    if (!active.has(device.radioId)) removeDevice(protocol, device.radioId);
  }
}

export function getDevice(id) {
  return devices.get(id) || null;
}

export function listDevices(protocol) {
  return [...devices.values()].filter((device) => !protocol || device.protocol === protocol);
}

export function pruneVirtualDevices(protocol, { olderThanMs = 0, dryRun = false } = {}) {
  const now = Date.now();
  const removed = [];
  for (const device of listDevices(protocol)) {
    // SDK-tracked peers are never considered virtual cleanup candidates.
    if (device.state?.knownPeer) continue;
    if (olderThanMs > 0 && now - Number(device._lastUpdated || 0) < olderThanMs) continue;
    removed.push(device.id);
    if (!dryRun) {
      devices.delete(device.id);
      emit({ type: "device-removed", protocol: device.protocol, device: device.id, data: device });
    }
  }
  if (!dryRun && removed.length > 0) persistSnapshot();
  return removed;
}

let homeCategories = [];
let homeLayout = [];
let deviceOrders = {};

export function setDeviceOrder(category, ids) {
  const next = { ...deviceOrders };
  if (ids.length) next[category] = ids;
  else delete next[category];
  persistence.saveSnapshot?.({ ...getSnapshot(), deviceOrders: next });
  deviceOrders = next;
  emit({ type: "device-order", category, ids });
}

export function setHomeLayout(layout) {
  persistence.saveSnapshot?.({ ...getSnapshot(), homeLayout: layout });
  homeLayout = layout;
  emit({ type: "home-layout", homeLayout });
}

export function setHomeCategories(categories) {
  const layout = homeLayout.map(key => key?.startsWith("custom-") && !categories.some(c => c.key === key) ? null : key);
  const orders = Object.fromEntries(Object.entries(deviceOrders).filter(([key]) =>
    !key.startsWith("custom-") || categories.some(c => c.key === key)));
  persistence.saveSnapshot?.({ ...getSnapshot(), homeCategories: categories, homeLayout: layout, deviceOrders: orders });
  deviceOrders = orders;
  homeCategories = categories;
  homeLayout = layout;
  emit({ type: "home-categories", homeCategories, homeLayout, deviceOrders });
}

export function getSnapshot() {
  return {
    homeCategories,
    homeLayout,
    deviceOrders,
    controllers: Object.fromEntries(controllers),
    devices: listDevices(),
  };
}

export function hydrateSnapshot(snapshot = {}) {
  deviceOrders = snapshot.deviceOrders ?? {};
  homeLayout = Array.isArray(snapshot.homeLayout) ? snapshot.homeLayout : [];
  homeCategories = Array.isArray(snapshot.homeCategories) ? snapshot.homeCategories : [];
  devices.clear();
  controllers.set("zigbee", { protocol: "zigbee", status: "stopped", operation: null });
  controllers.set("zwave", { protocol: "zwave", status: "stopped", operation: null });
  controllers.set("mqtt", { protocol: "mqtt", status: "stopped", operation: null, subscriptions: [] });
  controllers.set("matter", { protocol: "matter", status: "stopped", operation: null });
  controllers.set("ble", { protocol: "ble", status: "stopped", operation: null });

  if (snapshot.controllers && typeof snapshot.controllers === "object") {
    for (const [protocol, state] of Object.entries(snapshot.controllers)) {
      if (!state || typeof state !== "object") continue;
      controllers.set(protocol, { protocol, ...toJsonSafe(state) });
    }
  }
  if (Array.isArray(snapshot.devices)) {
    for (const device of snapshot.devices) {
      if (!device?.id || typeof device !== "object") continue;
      const safeDevice = toJsonSafe(device);
      devices.set(device.id, normalizeDevice(safeDevice));
    }
  }
}

export function resetDeviceStore() {
  deviceOrders = {};
  homeLayout = [];
  homeCategories = [];
  devices.clear();
  controllers.set("zigbee", { protocol: "zigbee", status: "stopped", operation: null });
  controllers.set("zwave", { protocol: "zwave", status: "stopped", operation: null });
  controllers.set("mqtt", { protocol: "mqtt", status: "stopped", operation: null, subscriptions: [] });
  controllers.set("matter", { protocol: "matter", status: "stopped", operation: null });
  controllers.set("ble", { protocol: "ble", status: "stopped", operation: null });
  listeners.clear();
  persistence = { saveSnapshot: null, appendEvent: null };
}


