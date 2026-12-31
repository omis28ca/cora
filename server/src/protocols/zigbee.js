import { locateRadio } from "./usb.js";
import { initialAvailability, startZigbeeRecovery } from "./zigbee-recovery.js";
import { mkdir } from "fs/promises";
import path from "path";
import { Controller, setLogger as setHerdsmanLogger } from "zigbee-herdsman";
import * as zhc from "zigbee-herdsman-converters";
import {
  getDevice,
  makeDeviceId,
  recordRecovery,
  reconcileDevices,
  removeDevice,
  setControllerState,
  updateDeviceState,
  upsertDevice,
} from "../devices/store.js";
import { toJsonSafe } from "../utils/json.js";

const logger = {
  debug: (message, namespace) => {
    if (process.env.ZIGBEE_DEBUG === "true") console.debug(`[zigbee:${namespace}] ${resolveMessage(message)}`);
  },
  info: (message, namespace) => console.log(`[zigbee:${namespace}] ${resolveMessage(message)}`),
  warning: (message, namespace) => console.warn(`[zigbee:${namespace}] ${resolveMessage(message)}`),
  error: (message, namespace) => console.error(`[zigbee:${namespace}] ${resolveMessage(message)}`),
};

function resolveMessage(message) {
  return typeof message === "function" ? message() : message;
}

function radioIdFromDeviceId(deviceId) {
  return String(deviceId).replace(/^zigbee:/, "").toLowerCase();
}

function eventTypeMatches(converterType, messageType) {
  return Array.isArray(converterType)
    ? converterType.includes(messageType)
    : converterType === messageType;
}

function exposeDTO(expose) {
  return toJsonSafe(expose);
}

export class ZigbeeAdapter {
  constructor(config, dependencies = {}) {
    this.config = config;
    this.listPorts = dependencies.listPorts;
    this.controllerFactory = dependencies.controllerFactory || ((options) => new Controller(options));
    this.converters = dependencies.converters || zhc;
    this.controller = null;
    this.definitions = new Map();
    this.stopping = false;
    this.restartTimer = null;
    this.restartDelay = 2000;
    this.interviewingDevices = new Set();
    this.recovery = null;
  }

  async start() {
    if (!this.config.enabled) {
      setControllerState("zigbee", { status: "disabled", operation: null });
      return;
    }
    if (this.controller) return;

    this.stopping = false;
    setControllerState("zigbee", {
      status: "starting",
      operation: null,
      port: null,
      error: null,
      adapter: this.config.adapter,
    });
    await Promise.all([
      mkdir(path.dirname(this.config.databasePath), { recursive: true }),
      mkdir(path.dirname(this.config.coordinatorBackupPath), { recursive: true }),
    ]);

    setHerdsmanLogger(logger);
    this.converters.setLogger?.(logger);
    let controller;
    try {
      const usb = await locateRadio(this.config, this.listPorts);
      if (this.stopping) return;
      setControllerState("zigbee", { port: usb.path });
      controller = this.controllerFactory({
        network: {
          panID: this.config.panId,
          extendedPanID: [...this.config.extendedPanId],
          channelList: [this.config.channel],
          networkKey: [...this.config.networkKey],
        },
        serialPort: {
          path: usb.path,
          adapter: this.config.adapter,
          baudRate: this.config.baudRate,
          rtscts: this.config.rtscts,
        },
        databasePath: this.config.databasePath,
        databaseBackupPath: this.config.databaseBackupPath,
        backupPath: this.config.coordinatorBackupPath,
        adapter: {
          disableLED: false,
        },
        acceptJoiningDeviceHandler: async () => true,
      });
      this.controller = controller;
      this.attachControllerEvents(controller);
      const startResult = await controller.start();
      if (this.stopping || this.controller !== controller) {
        if (this.controller === controller) {
          this.controller = null;
          await controller.stop();
        }
        return;
      }
      const activeRadioIds = new Set();
      for (const device of controller.getDevicesIterator((candidate) => candidate.type !== "Coordinator")) {
        activeRadioIds.add(device.ieeeAddr.toLowerCase());
        await this.registerDevice(device);
        await this.dispatchDeviceEvent("start", device);
        await this.configureDevice(device);
      }
      reconcileDevices("zigbee", activeRadioIds);
      const network = await controller.getNetworkParameters();
      const coordinator = await controller.getCoordinatorVersion();
      await usb.remember?.();
      if (this.stopping || this.controller !== controller) return;
      this.restartDelay = 2000;
      setControllerState("zigbee", {
        status: "ready",
        operation: null,
        error: null,
        startResult,
        network,
        coordinator,
        permitJoin: controller.getPermitJoin(),
      });
      if (!this.restartTimer) {
        this.recovery = startZigbeeRecovery(
          controller,
          () => controller.getPermitJoin() || this.interviewingDevices.size > 0,
          device => this.interview(device.ieeeAddr, false),
          this.config.retryOfflineDevices !== false
        );
      }
    } catch (error) {
      if (this.stopping) return;
      if (controller && this.controller !== controller) return;
      this.controller = null;
      try {
        await controller?.stop();
      } catch {
        // The adapter may never have opened.
      }
      setControllerState("zigbee", { status: "error", error: error.message });
      this.scheduleRestart();
      throw error;
    }
  }

  attachControllerEvents(controller) {
    const run = (operation) => operation().catch((error) => console.error("[zigbee] event failed:", error));
    controller.on("message", (message) => run(() => this.handleMessage(message)));
    controller.on("deviceJoined", ({ device }) => run(() => this.handleDeviceJoined(device)));
    controller.on("deviceInterview", ({ device, status }) => run(() => this.handleInterview(device, status)));
    controller.on("deviceAnnounce", ({ device }) => run(() => this.handleDeviceLifecycle("deviceAnnounce", device)));
    controller.on("deviceNetworkAddressChanged", ({ device }) =>
      run(() => this.handleDeviceLifecycle("deviceNetworkAddressChanged", device))
    );
    controller.on("deviceLeave", ({ ieeeAddr }) => {
      removeDevice("zigbee", ieeeAddr.toLowerCase());
      this.definitions.delete(ieeeAddr.toLowerCase());
    });
    controller.on("permitJoinChanged", ({ permitted, time }) => {
      setControllerState("zigbee", {
        permitJoin: permitted,
        operation: permitted ? "permit-join" : null,
        permitJoinSeconds: time,
      });
    });
    controller.on("adapterDisconnected", () => {
      setControllerState("zigbee", { status: "error", error: "Coordinator disconnected" });
      this.scheduleRestart();
    });
  }

  scheduleRestart() {
    this.recovery?.stop();
    this.recovery = null;
    if (this.stopping || this.restartTimer || !this.config.enabled) return;
    const delay = this.restartDelay;
    this.restartDelay = Math.min(this.restartDelay * 2, 60000);
    this.restartTimer = setTimeout(async () => {
      this.restartTimer = null;
      const oldController = this.controller;
      this.controller = null;
      if (oldController) {
        try {
          await oldController.stop();
        } catch {
          // The serial connection is already gone.
        }
      }
      try {
        if (!this.stopping) await this.start();
      } catch (error) {
        console.error(`[zigbee] reconnect failed: ${error.message}`);
      }
    }, delay);
    this.restartTimer.unref?.();
  }

  async registerDevice(device, extra = {}) {
    const radioId = device.ieeeAddr.toLowerCase();
    let definition;
    try {
      definition = await this.converters.findByDevice(device, true);
    } catch (error) {
      console.warn(`[zigbee] cannot resolve ${radioId}: ${error.message}`);
    }
    if (definition) this.definitions.set(radioId, definition);
    const options = {};
    const exposes = definition
      ? (typeof definition.exposes === "function" ? definition.exposes(device, options) : definition.exposes).map(exposeDTO)
      : [];
    return upsertDevice("zigbee", radioId, {
      name: definition ? `${definition.vendor} ${definition.model}` : device.modelID || radioId,
      manufacturer: definition?.vendor || device.manufacturerName,
      model: definition?.model || device.modelID,
      description: definition?.description,
      supported: Boolean(definition && !definition.generated),
      configured: Boolean(!definition?.configure || device.meta?.coraConfiguredVersion === definition.version),
      interviewStatus: String(device.interviewState || "unknown").toLowerCase(),
      availability: this.config.retryOfflineDevices === false ? "online" : initialAvailability(device),
      lastSeen: Math.max(device.lastSeen || 0, getDevice(makeDeviceId("zigbee", radioId))?.lastSeen || 0) || null,
      linkquality: device.linkquality,
      endpoints: device.endpoints.map((endpoint) => ({
        id: endpoint.ID,
        profileId: endpoint.profileID,
        deviceId: endpoint.deviceID,
        inputClusters: endpoint.inputClusters,
        outputClusters: endpoint.outputClusters,
      })),
      exposes,
      ...extra,
    });
  }

  async dispatchDeviceEvent(type, device, extra = {}) {
    const data = {
      device,
      state: getDevice(makeDeviceId("zigbee", device.ieeeAddr.toLowerCase()))?.state || {},
      options: {},
      deviceExposesChanged: () => this.registerDevice(device),
      ...extra,
    };
    const event = { type, data };
    const definition = this.definitions.get(device.ieeeAddr.toLowerCase());
    const results = await Promise.allSettled([
      Promise.resolve().then(() => this.converters.onEvent?.(event)),
      Promise.resolve().then(() => definition?.onEvent?.(event)),
    ]);
    for (const result of results) {
      if (result.status === "rejected") {
        console.error(`[zigbee] ${type} converter hook failed for ${device.ieeeAddr}: ${result.reason.message}`);
      }
    }
  }

  async handleDeviceJoined(device) {
    await this.registerDevice(device, { interviewStatus: "started" });
    await this.dispatchDeviceEvent("deviceJoined", device);
  }

  async handleDeviceLifecycle(type, device) {
    await this.registerDevice(device, { availability: "online", lastSeen: Date.now() });
    await this.dispatchDeviceEvent(type, device);
  }

  async handleInterview(device, status) {
    await this.registerDevice(device, { interviewStatus: status });
    await this.dispatchDeviceEvent("deviceInterview", device, { status });
    if (status !== "successful") return;
    await this.configureDevice(device, true);
  }

  async configureDevice(device, force = false) {
    const definition = this.definitions.get(device.ieeeAddr.toLowerCase());
    if (!definition?.configure) return;
    if (!force && device.meta?.coraConfiguredVersion === definition.version) return;
    const coordinator = this.controller?.getDevicesByType("Coordinator")[0];
    const coordinatorEndpoint = coordinator?.getEndpoint(1) || coordinator?.endpoints?.[0];
    if (coordinatorEndpoint) {
      try {
        await definition.configure(device, coordinatorEndpoint, definition);
        device.meta.coraConfiguredVersion = definition.version;
        device.save();
        await this.registerDevice(device, { configured: true });
      } catch (error) {
        console.error(`[zigbee] configure failed for ${device.ieeeAddr}: ${error.message}`);
        await this.registerDevice(device, { configured: false, configurationError: error.message });
      }
    }
  }

  async handleMessage(message) {
    const device = message.device;
    const radioId = device.ieeeAddr.toLowerCase();
    let definition = this.definitions.get(radioId);
    if (!definition) {
      await this.registerDevice(device);
      definition = this.definitions.get(radioId);
    }
    if (!definition) return;

    const matching = definition.fromZigbee.filter(
      (converter) => converter.cluster === message.cluster && eventTypeMatches(converter.type, message.type)
    );
    const currentState = getDevice(makeDeviceId("zigbee", radioId))?.state || {};
    const publish = async (payload) => {
      if (!payload || typeof payload !== "object") return;
      this.converters.postProcessConvertedFromZigbeeMessage?.(definition, payload, {}, device);
      updateDeviceState("zigbee", radioId, {
        ...payload,
        linkquality: message.linkquality,
      });
    };
    const meta = {
      device,
      logger,
      state: currentState,
      deviceExposesChanged: () => this.registerDevice(device),
    };
    let payload = {};
    for (const converter of matching) {
      try {
        const converted = await converter.convert(definition, message, publish, {}, meta);
        if (converted) payload = { ...payload, ...converted };
      } catch (error) {
        console.error(`[zigbee] fromZigbee conversion failed for ${radioId}: ${error.message}`);
      }
    }
    if (Object.keys(payload).length > 0) await publish(payload);
    else await this.registerDevice(device, { lastSeen: Date.now(), linkquality: message.linkquality });
  }

  getEndpoint(device, definition, endpointName) {
    if (endpointName != null && !Number.isNaN(Number(endpointName))) {
      return device.getEndpoint(Number(endpointName));
    }
    const mapping = definition.endpoint?.(device) || {};
    if (endpointName && mapping[endpointName]) return device.getEndpoint(mapping[endpointName]);
    if (mapping.default) return device.getEndpoint(mapping.default);
    return device.endpoints[0];
  }

  async sendCommand(deviceId, payload, options = {}) {
    if (!this.controller) throw new Error("Zigbee controller is not ready");
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("Zigbee payload must be an object");
    }
    const radioId = radioIdFromDeviceId(deviceId);
    const device = this.controller.getDeviceByIeeeAddr(radioId);
    if (!device) throw new Error(`Unknown Zigbee device: ${deviceId}`);
    let definition = this.definitions.get(radioId);
    if (!definition) {
      definition = await this.converters.findByDevice(device, true);
      if (definition) this.definitions.set(radioId, definition);
    }
    if (!definition) throw new Error(`No converter definition for ${radioId}`);

    const state = getDevice(makeDeviceId("zigbee", radioId))?.state || {};
    const endpointMapping = definition.endpoint?.(device) || {};
    const endpointNames = Object.keys(endpointMapping).filter((name) => name !== "default");
    const entries = Object.entries(payload);
    const sorter = typeof payload.state === "string" && payload.state.toLowerCase() === "off" ? 1 : -1;
    entries.sort(([key]) => (["state", "brightness", "brightness_percent"].includes(key) ? sorter : -sorter));

    const used = new Map();
    let optimistic = {};
    for (const [originalKey, value] of entries) {
      let key = originalKey;
      let endpointName = options.endpoint;
      for (const candidate of endpointNames) {
        if (key.endsWith(`_${candidate}`)) {
          key = key.slice(0, -(candidate.length + 1));
          endpointName = candidate;
          break;
        }
      }
      const target = this.getEndpoint(device, definition, endpointName);
      if (!target) throw new Error(`Unknown endpoint '${endpointName}' for ${radioId}`);
      const converter = definition.toZigbee.find(
        (candidate) =>
          (!candidate.key || candidate.key.includes(key)) &&
          (!candidate.endpoints || (endpointName && candidate.endpoints.includes(String(endpointName))))
      );
      if (!converter?.convertSet) throw new Error(`No writable Zigbee converter for '${key}' on ${radioId}`);
      const endpointUsed = used.get(target.ID) || new Set();
      if (endpointUsed.has(converter)) continue;

      const message = { ...payload };
      if (endpointName) {
        for (const [messageKey, messageValue] of Object.entries(message)) {
          if (messageKey.endsWith(`_${endpointName}`)) {
            delete message[messageKey];
            message[messageKey.slice(0, -(String(endpointName).length + 1))] = messageValue;
          }
        }
      }
      const meta = {
        endpoint_name: endpointName == null ? undefined : String(endpointName),
        options: {},
        message,
        device,
        state,
        mapped: definition,
        publish: (published) => updateDeviceState("zigbee", radioId, published),
      };
      const result = await converter.convertSet(target, key, value, meta);
      if (result?.state) {
        const resultState = { ...result.state };
        if (endpointName) {
          for (const resultKey of Object.keys(resultState)) {
            resultState[`${resultKey}_${endpointName}`] = resultState[resultKey];
            delete resultState[resultKey];
          }
        }
        optimistic = { ...optimistic, ...resultState };
      }
      endpointUsed.add(converter);
      used.set(target.ID, endpointUsed);
    }
    if (Object.keys(optimistic).length > 0) updateDeviceState("zigbee", radioId, optimistic);
    return { accepted: true, state: optimistic };
  }

  async permitJoin(seconds = 180) {
    if (!this.controller) throw new Error("Zigbee controller is not ready");
    const duration = Number(seconds);
    if (!Number.isInteger(duration) || duration < 0 || duration > 254) {
      throw new RangeError("Permit-join duration must be an integer from 0 to 254 seconds");
    }
    await this.controller.permitJoin(duration);
    return { permitted: duration > 0, seconds: duration };
  }

  interview(deviceId, ignoreCache = true) {
    if (!this.controller) throw new Error("Zigbee controller is not ready");
    const radioId = radioIdFromDeviceId(deviceId);
    const device = this.controller.getDeviceByIeeeAddr(radioId);
    if (!device) throw new Error(`Unknown Zigbee device: ${deviceId}`);
    if (this.interviewingDevices.has(radioId)) throw new Error(`Zigbee device ${radioId} is already being interviewed`);
    this.interviewingDevices.add(radioId);
    void (async () => {
      const startedAt = Date.now();
      let outcome = "error";
      try {
        await this.handleInterview(device, "started");
        await device.interview(ignoreCache);
        await this.handleInterview(device, "successful");
        outcome = "responded";
      } catch (error) {
        await this.handleInterview(device, "failed").catch(() => {});
        console.error(`[zigbee] interview failed for ${radioId}: ${error.message}`);
      } finally {
        this.interviewingDevices.delete(radioId);
        recordRecovery("zigbee", makeDeviceId("zigbee", radioId), ignoreCache ? "manual" : "automatic",
          "interview", outcome, startedAt);
      }
    })();
    return { accepted: true };
  }

  async remove(deviceId, force = false) {
    if (!this.controller) throw new Error("Zigbee controller is not ready");
    const radioId = radioIdFromDeviceId(deviceId);
    const device = this.controller.getDeviceByIeeeAddr(radioId);
    if (!device) throw new Error(`Unknown Zigbee device: ${deviceId}`);
    try {
      await device.removeFromNetwork(true);
    } catch (error) {
      if (!force) throw error;
      device.removeFromDatabase(true);
    }
    removeDevice("zigbee", radioId);
    this.definitions.delete(radioId);
    return { removed: true };
  }

  async backup() {
    if (!this.controller) throw new Error("Zigbee controller is not ready");
    await this.controller.backup();
    return { path: this.config.coordinatorBackupPath };
  }

  async stop() {
    this.stopping = true;
    this.recovery?.stop();
    this.recovery = null;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.interviewingDevices.clear();
    const controller = this.controller;
    this.controller = null;
    try {
      const hooks = [...this.definitions].map(([radioId, definition]) =>
        Promise.resolve().then(() => definition?.onEvent?.({ type: "stop", data: { ieeeAddr: radioId } }))
      );
      const results = await Promise.allSettled(hooks);
      for (const result of results) {
        if (result.status === "rejected") console.error(`[zigbee] stop converter hook failed: ${result.reason.message}`);
      }
    } finally {
      this.definitions.clear();
      try {
        if (controller) await controller.stop();
      } finally {
        setControllerState("zigbee", { status: "stopped", operation: null, permitJoin: false });
      }
    }
  }
}

