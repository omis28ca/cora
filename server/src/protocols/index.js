import { ZigbeeAdapter } from "./zigbee.js";
import { ZWaveAdapter } from "./zwave.js";
import { MqttAdapter } from "./mqtt.js";
import { MatterAdapter } from "./matter.js";
import { BleAdapter } from "./ble.js";

let adapters = new Map();

export function configureProtocols(config, dependencies = {}) {
  adapters = new Map([
    ["zigbee", dependencies.zigbeeAdapter || new ZigbeeAdapter(config.zigbee, dependencies.zigbee)],
    ["zwave", dependencies.zwaveAdapter || new ZWaveAdapter(config.zwave, dependencies.zwave)],
    ["mqtt", dependencies.mqttAdapter || new MqttAdapter(config.mqtt, dependencies.mqtt)],
    ["matter", dependencies.matterAdapter || new MatterAdapter(config.matter, dependencies.matter)],
    ["ble", dependencies.bleAdapter || new BleAdapter(config.ble, dependencies.ble)],
  ]);
  return adapters;
}

export function getProtocol(protocol) {
  const adapter = adapters.get(protocol);
  if (!adapter) throw new Error(`Unsupported protocol: ${protocol}`);
  return adapter;
}

export async function startProtocols() {
  const results = await Promise.allSettled(
    [...adapters.entries()].map(async ([protocol, adapter]) => {
      await adapter.start();
      return protocol;
    })
  );
  for (const result of results) {
    if (result.status === "rejected") console.error(`[protocols] startup failed: ${result.reason.message}`);
  }
  return results;
}

export async function stopProtocols() {
  const results = await Promise.allSettled([...adapters.values()].map((adapter) => adapter.stop()));
  for (const result of results) {
    if (result.status === "rejected") console.error(`[protocols] shutdown failed: ${result.reason.message}`);
  }
}

export async function executeAction(action) {
  const adapter = getProtocol(action.protocol);
  if (action.protocol === "zigbee") {
    return adapter.sendCommand(action.device, action.payload, { endpoint: action.endpoint });
  }
  if (action.protocol === "zwave") {
    return adapter.sendCommand(action.device, action.valueId, action.value, action.options);
  }
  if (action.protocol === "mqtt") {
    const topic =
      typeof action.topic === "string" && action.topic
        ? action.topic
        : String(action.device || "").replace(/^mqtt:/, "");
    return adapter.sendCommand(topic, action.payload, action.options);
  }
  if (action.protocol === "matter") {
    return adapter.sendCommand(action.device, action.payload, action.options);
  }
  if (action.protocol === "ble") {
    return adapter.sendCommand(action.device, action.payload, action.options);
  }
  throw new Error(`Unsupported action protocol: ${action.protocol}`);
}

