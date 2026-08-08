import { setControllerState, updateBleState, upsertDevice } from "../devices/store.js";

function normalizeDeviceId(deviceId) {
  const normalized = String(deviceId || "").replace(/^ble:/, "").trim();
  if (!normalized) throw new TypeError("BLE deviceId is required");
  return normalized;
}

export class BleAdapter {
  constructor(config = {}) {
    this.config = config;
    this.running = false;
  }

  async start() {
    if (!this.config.enabled) {
      setControllerState("ble", { status: "disabled", operation: null });
      return;
    }
    this.running = true;
    setControllerState("ble", {
      status: "ready",
      operation: null,
      adapter: this.config.adapter,
      scanMode: this.config.scanMode,
    });

    for (const seed of this.config.seedDevices || []) {
      if (!seed?.id) continue;
      upsertDevice("ble", seed.id, {
        name: seed.name || `BLE ${seed.id}`,
        state: seed.state || {},
        services: seed.services || [],
      });
    }
  }

  async stop() {
    this.running = false;
    setControllerState("ble", { status: "stopped", operation: null });
  }

  async sendCommand(deviceId, payload, options = {}) {
    if (!this.running) throw new Error("BLE controller is not ready");
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("BLE payload must be an object");
    }
    const radioId = normalizeDeviceId(deviceId);
    const next = updateBleState(radioId, payload);
    return { accepted: true, device: next.id, options };
  }

  async ingestState(deviceId, state, metadata = {}) {
    if (!this.running) throw new Error("BLE controller is not ready");
    if (!state || typeof state !== "object" || Array.isArray(state)) {
      throw new TypeError("BLE state must be an object");
    }
    const radioId = normalizeDeviceId(deviceId);
    const next = updateBleState(radioId, state, metadata);
    return { accepted: true, device: next.id };
  }
}

