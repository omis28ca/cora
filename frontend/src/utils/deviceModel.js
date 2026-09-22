/**
 * Shared device normalisation helpers.
 *
 * The backend stores raw, protocol specific payloads (Zigbee state objects,
 * Z-Wave value maps, MQTT payloads, ...). The Home view needs a single,
 * friendly shape so it can render generic controls (power, level, setpoint)
 * without caring about the radio underneath.
 */

export const CATEGORY_DEFS = [
  { key: "pool", label: "Pool & Spa", icon: "pool" },
  { key: "lights", label: "Lights", icon: "light" },
  { key: "climate", label: "Climate", icon: "thermostat" },
  { key: "outlets", label: "Outlets", icon: "outlet" },
  { key: "fan", label: "Fan", icon: "fan" },
  { key: "tv", label: "TVs", icon: "tv" },
  { key: "solar", label: "Solar", icon: "solar" },
  { key: "locks", label: "Locks", icon: "lock" },
  { key: "sensors", label: "Sensors", icon: "sensor" },
  { key: "other", label: "Other", icon: "chip" },
];

export const CATEGORY_MAP = Object.fromEntries(CATEGORY_DEFS.map((entry) => [entry.key, entry]));

const NAME_RULES = [
  ["pool", /pool|spa\b|hot ?tub|jacuzzi|jets|heater/i],
  ["solar", /solar|inverter|\bpv\b|photovolt/i],
  ["tv", /\btv\b|television|roku|chromecast|apple ?tv|firestick|shield|soundbar|receiver|media/i],
  ["fan", /\bfan\b|ventil|exhaust/i],
  ["climate", /thermostat|hvac|climate|furnace|heat ?pump|\bac\b|air ?con|radiator|trv/i],
  ["locks", /\block\b|deadbolt|garage|door ?opener|gate/i],
  ["lights", /light|lamp|bulb|dimmer|sconce|chandelier|\bled\b|strip|downlight/i],
  ["outlets", /outlet|plug|socket|receptacle|relay|switch/i],
  ["sensors", /sensor|motion|contact|leak|water|smoke|button|remote|humid|\btemp\b|door|window/i],
];

function titleize(value) {
  return String(value || "")
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function toNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function parsePayload(state) {
  if (!state) return {};
  if (typeof state.payload === "string") {
    try {
      const parsed = JSON.parse(state.payload);
      return parsed && typeof parsed === "object" ? parsed : { value: state.payload };
    } catch {
      return { value: state.payload };
    }
  }
  if (state.payload && typeof state.payload === "object") return state.payload;
  return state;
}

function booleanFrom(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value > 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["on", "true", "1", "open", "opened", "unlocked"].includes(normalized)) return true;
    if (["off", "false", "0", "close", "closed", "locked"].includes(normalized)) return false;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Z-Wave value helpers                                                */
/* ------------------------------------------------------------------ */

function zwaveEntries(device) {
  return Object.values(device?.values || {});
}

function findZwave(device, predicate) {
  return zwaveEntries(device).find((entry) => {
    try {
      return predicate(entry);
    } catch {
      return false;
    }
  });
}

const isBinarySwitch = (entry) => /binary switch/i.test(entry.commandClassName || "");
const isMultilevel = (entry) => /multilevel switch/i.test(entry.commandClassName || "");
const isSetpoint = (entry) => /thermostat setpoint/i.test(entry.commandClassName || "");

/* ------------------------------------------------------------------ */
/* Normalisation                                                       */
/* ------------------------------------------------------------------ */

function describeZigbee(device) {
  const state = device.state || {};
  const metrics = [];
  const on = booleanFrom(state.state);
  const brightness = toNumber(state.brightness);
  const setpoint = toNumber(state.occupied_heating_setpoint ?? state.current_heating_setpoint);
  const temperature = toNumber(state.local_temperature ?? state.temperature);

  if (toNumber(state.power) != null) metrics.push({ label: "Power", value: toNumber(state.power), unit: "W" });
  if (toNumber(state.energy) != null) metrics.push({ label: "Energy", value: toNumber(state.energy), unit: "kWh" });
  if (toNumber(state.humidity) != null) metrics.push({ label: "Humidity", value: toNumber(state.humidity), unit: "%" });
  if (toNumber(state.battery) != null) metrics.push({ label: "Battery", value: toNumber(state.battery), unit: "%" });
  if (typeof state.occupancy === "boolean") metrics.push({ label: "Motion", value: state.occupancy ? "Detected" : "Clear" });
  if (typeof state.contact === "boolean") metrics.push({ label: "Contact", value: state.contact ? "Closed" : "Open" });

  return {
    power: on == null ? null : { on },
    level: brightness == null ? null : { value: Math.round((brightness / 254) * 100), min: 0, max: 100, step: 5, unit: "%" },
    setpoint:
      setpoint == null
        ? null
        : { value: setpoint, min: 5, max: 35, step: 0.5, unit: "°C" },
    temperature: temperature == null ? null : { value: temperature, unit: "°C" },
    metrics,
    online: state.availability ? state.availability !== "offline" : null,
  };
}

function describeZwave(device) {
  const metrics = [];
  const binary = findZwave(device, (entry) => isBinarySwitch(entry) && /currentValue|targetValue/i.test(entry.propertyName));
  const multilevel = findZwave(device, (entry) => isMultilevel(entry) && /currentValue|targetValue/i.test(entry.propertyName));
  const setpointEntry = findZwave(device, (entry) => isSetpoint(entry) && entry.metadata?.writeable);
  const tempEntry = findZwave(
    device,
    (entry) => /air temperature/i.test(entry.propertyKeyName || entry.metadata?.label || "")
  );

  for (const entry of zwaveEntries(device)) {
    const unit = entry.metadata?.unit;
    if (!unit || typeof entry.value !== "number") continue;
    if (entry === tempEntry) continue;
    if (["W", "kWh", "V", "A", "%"].includes(unit)) {
      metrics.push({ label: titleize(entry.metadata?.label || entry.propertyName), value: entry.value, unit });
    }
  }

  const on = binary ? booleanFrom(binary.value) : multilevel ? toNumber(multilevel.value) > 0 : null;
  const levelValue = multilevel ? toNumber(multilevel.value) : null;

  return {
    power: on == null ? null : { on },
    level:
      levelValue == null
        ? null
        : { value: Math.round((Math.min(levelValue, 99) / 99) * 100), min: 0, max: 100, step: 5, unit: "%" },
    setpoint:
      setpointEntry && toNumber(setpointEntry.value) != null
        ? {
            value: toNumber(setpointEntry.value),
            min: toNumber(setpointEntry.metadata?.min) ?? 5,
            max: toNumber(setpointEntry.metadata?.max) ?? 40,
            step: 1,
            unit: setpointEntry.metadata?.unit || "°C",
          }
        : null,
    temperature:
      tempEntry && toNumber(tempEntry.value) != null
        ? { value: toNumber(tempEntry.value), unit: tempEntry.metadata?.unit || "°C" }
        : null,
    metrics: metrics.slice(0, 4),
    online: device.status ? !/dead|unknown/i.test(device.status) : null,
  };
}

function describeGeneric(device) {
  const payload = parsePayload(device.state);
  const on = booleanFrom(payload.state ?? payload.onOff ?? payload.on ?? payload.value);
  const brightness = toNumber(payload.brightness ?? payload.level);
  const temperature = toNumber(payload.temperature ?? payload.temp);
  const metrics = [];
  if (toNumber(payload.power) != null) metrics.push({ label: "Power", value: toNumber(payload.power), unit: "W" });
  if (toNumber(payload.humidity) != null) metrics.push({ label: "Humidity", value: toNumber(payload.humidity), unit: "%" });
  if (toNumber(payload.battery) != null) metrics.push({ label: "Battery", value: toNumber(payload.battery), unit: "%" });

  return {
    power: on == null ? null : { on },
    level: brightness == null ? null : { value: Math.round(brightness > 100 ? (brightness / 254) * 100 : brightness), min: 0, max: 100, step: 5, unit: "%" },
    setpoint: null,
    temperature: temperature == null ? null : { value: temperature, unit: "°C" },
    metrics,
    online: null,
  };
}

export function categorizeDevice(device, traits) {
  const haystack = [device.name, device.alias, device.discoveredName, device.radioId, device.state?.topic]
    .filter(Boolean)
    .join(" ");

  for (const [key, pattern] of NAME_RULES) {
    if (pattern.test(haystack)) return key;
  }
  if (traits?.setpoint) return "climate";
  if (traits?.level) return "lights";
  if (traits?.power) return "outlets";
  if (traits?.metrics?.length || traits?.temperature) return "sensors";
  return "other";
}

/**
 * Convert a raw store device into a UI friendly model.
 */
export function describeDevice(device) {
  if (!device) return null;
  const traits =
    device.protocol === "zigbee"
      ? describeZigbee(device)
      : device.protocol === "zwave"
        ? describeZwave(device)
        : describeGeneric(device);

  return {
    id: device.id,
    protocol: device.protocol,
    name: titleize(device.name || device.alias || device.discoveredName || device.radioId || device.id),
    raw: device,
    category: categorizeDevice(device, traits),
    lastUpdated: device._lastUpdated || null,
    ...traits,
  };
}

export function describeAll(devices) {
  return Object.values(devices || {})
    .map((device) => describeDevice(device))
    .filter(Boolean);
}

export function groupByCategory(models) {
  const groups = new Map();
  for (const model of models) {
    if (!groups.has(model.category)) groups.set(model.category, []);
    groups.get(model.category).push(model);
  }
  return CATEGORY_DEFS.filter((def) => groups.has(def.key)).map((def) => ({
    ...def,
    devices: groups.get(def.key).sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

export function setPower(store, model, on) {
  const device = model.raw;
  switch (model.protocol) {
    case "zigbee":
      return store.sendZigbeeCommand(model.id, { state: on ? "ON" : "OFF" });
    case "zwave": {
      const binary = findZwave(device, (entry) => isBinarySwitch(entry) && /targetValue/i.test(entry.propertyName));
      if (binary) return store.sendZwaveCommand(model.id, binary.valueId, on);
      const multilevel = findZwave(device, (entry) => isMultilevel(entry) && /targetValue/i.test(entry.propertyName));
      if (multilevel) return store.sendZwaveCommand(model.id, multilevel.valueId, on ? 99 : 0);
      throw new Error("This Z-Wave device has no writable switch value");
    }
    case "matter":
      return store.sendMatterCommand(model.id, { command: on ? "on" : "off" });
    case "ble":
      return store.sendBleCommand(model.id, { command: on ? "on" : "off" });
    case "mqtt": {
      const topic = device.state?.topic;
      if (!topic) throw new Error("This MQTT device has no known topic");
      return store.publishMqtt(`${topic}/set`, on ? "ON" : "OFF");
    }
    default:
      throw new Error(`Unsupported protocol: ${model.protocol}`);
  }
}

export function setLevel(store, model, percent) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  const device = model.raw;
  switch (model.protocol) {
    case "zigbee":
      return store.sendZigbeeCommand(model.id, { brightness: Math.round((value / 100) * 254) });
    case "zwave": {
      const multilevel = findZwave(device, (entry) => isMultilevel(entry) && /targetValue/i.test(entry.propertyName));
      if (!multilevel) throw new Error("This device has no dimmer value");
      return store.sendZwaveCommand(model.id, multilevel.valueId, Math.round((value / 100) * 99));
    }
    case "matter":
      return store.sendMatterCommand(model.id, { command: "level", level: value });
    case "ble":
      return store.sendBleCommand(model.id, { command: "level", level: value });
    case "mqtt": {
      const topic = device.state?.topic;
      if (!topic) throw new Error("This MQTT device has no known topic");
      return store.publishMqtt(`${topic}/set`, JSON.stringify({ brightness: value }));
    }
    default:
      throw new Error(`Unsupported protocol: ${model.protocol}`);
  }
}

export function setSetpoint(store, model, value) {
  const device = model.raw;
  const rounded = Math.round(value * 2) / 2;
  switch (model.protocol) {
    case "zigbee":
      return store.sendZigbeeCommand(model.id, { occupied_heating_setpoint: rounded });
    case "zwave": {
      const entry = findZwave(device, (item) => isSetpoint(item) && item.metadata?.writeable);
      if (!entry) throw new Error("This device has no writable setpoint");
      return store.sendZwaveCommand(model.id, entry.valueId, rounded);
    }
    case "mqtt": {
      const topic = device.state?.topic;
      if (!topic) throw new Error("This MQTT device has no known topic");
      return store.publishMqtt(`${topic}/set`, JSON.stringify({ setpoint: rounded }));
    }
    default:
      throw new Error(`Setpoints are not supported for ${model.protocol}`);
  }
}

export function formatMetric(metric) {
  if (metric.value == null) return "—";
  if (typeof metric.value === "number") {
    const value = Math.abs(metric.value) >= 100 ? Math.round(metric.value) : Math.round(metric.value * 10) / 10;
    return `${value}${metric.unit ? ` ${metric.unit}` : ""}`;
  }
  return String(metric.value);
}

