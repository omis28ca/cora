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
export const DEVICE_ICONS = {
  light: "Light", outlet: "Outlet", switch: "Switch", remote: "Remote", sensor: "Sensor", thermostat: "Thermostat",
  fan: "Fan", tv: "TV", lock: "Lock", door: "Door", pool: "Pool", water: "Water",
  jets: "Jets", solar: "Solar panel", sun: "Sun", power: "Power", wifi: "Wi-Fi", chip: "Device",
};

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
  const heating = device.exposes?.flatMap(item => item.features || [item])
    .find(item => item.property === "occupied_heating_setpoint");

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
        : {
            value: setpoint,
            min: heating?.value_min ?? 5,
            max: heating?.value_max ?? 35,
            step: heating?.value_step || 0.5,
            unit: "°C",
          },
    temperature: temperature == null ? null : { value: temperature, unit: "°C" },
    metrics,
    online: device.availability === "online" ? true : device.availability === "offline" ? false :
      device.availability ? null : state.availability ? state.availability !== "offline" : null,
  };
}

function describeZwave(device) {
  const metrics = [];
  const binary = findZwave(device, (entry) => isBinarySwitch(entry) && /currentValue|targetValue/i.test(entry.propertyName));
  const multilevel = findZwave(device, (entry) => isMultilevel(entry) && /currentValue|targetValue/i.test(entry.propertyName));
  const setpointEntry = findZwave(device, (entry) => isSetpoint(entry) && entry.metadata?.writeable);
  const tempEntry = findZwave(
    device,
    (entry) => /(?:air|water) temperature/i.test(entry.propertyKeyName || entry.metadata?.label || "")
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
            min: setpointEntry.metadata?.min ?? (/F$/i.test(setpointEntry.metadata?.unit) ? 41 : 5),
            max: setpointEntry.metadata?.max ?? (/F$/i.test(setpointEntry.metadata?.unit) ? 104 : 40),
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
export function describeDevice(device, custom = []) {
  if (!device) return null;
  const traits =
    device.protocol === "zigbee"
      ? describeZigbee(device)
      : device.protocol === "zwave"
        ? describeZwave(device)
        : describeGeneric(device);

  const override = custom.find(item => item.key === device.homeCategory);
  const category = override?.key ?? (Object.hasOwn(CATEGORY_MAP, device.homeCategory)
    ? device.homeCategory : categorizeDevice(device, traits));
  return {
    id: device.id,
    protocol: device.protocol,
    name: device.alias || titleize(device.name || device.discoveredName || device.radioId || device.id),
    raw: device,
    category,
    icon: Object.hasOwn(DEVICE_ICONS, device.homeIcon) ? device.homeIcon : (override || CATEGORY_MAP[category]).icon,
    lastUpdated: device._lastUpdated || null,
    ...traits,
  };
}

export function describeAll(devices, custom = []) {
  return Object.values(devices || {})
    .map((device) => describeDevice(device, custom))
    .filter(Boolean);
}

export function moveDeviceTo(devices, source, destination) {
  const ids = devices.map(item => item.id);
  const from = ids.indexOf(source);
  const to = ids.indexOf(destination);
  if (from < 0 || to < 0 || from === to) return null;
  ids.splice(from, 1);
  ids.splice(to, 0, source);
  return ids;
}

export function groupByCategory(models, custom = [], orders = {}) {
  const groups = new Map();
  for (const model of models) {
    if (!groups.has(model.category)) groups.set(model.category, []);
    groups.get(model.category).push(model);
  }
  return [...CATEGORY_DEFS, ...custom].filter((def) => groups.has(def.key)).map((def) => {
    const order = orders[def.key] || [];
    const rank = new Map(order.map((id, index) => [id, index]));
    const devices = groups.get(def.key).sort((a, b) =>
      (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length) || a.name.localeCompare(b.name));
    return { ...def, devices, ordered: order.length > 0 };
  });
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
  const rounded = Number(value.toFixed(4));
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
