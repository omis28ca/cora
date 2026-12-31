import { locateRadio } from "./usb.js";
import { startDeadNodeRecovery } from "./zwave-recovery.js";
import { copyFile, mkdir, open, readFile, rename } from "fs/promises";
import { randomUUID } from "crypto";
import path from "path";
import {
  ControllerStatus,
  Driver,
  ExclusionStrategy,
  InclusionState,
  InclusionStrategy,
  InterviewStage,
  NodeStatus,
  RFRegion,
  SetValueStatus,
  ZWaveErrorCodes,
} from "zwave-js";
import {
  removeDevice,
  removeZwaveValue,
  reconcileDevices,
  recordRecovery,
  setControllerState,
  updateZwaveValue,
  upsertDevice,
} from "../devices/store.js";
import { DeviceCommandError, HttpError } from "../utils/errors.js";
import { toJsonSafe } from "../utils/json.js";

function enumLabel(enumeration, value) {
  return enumeration[value] ?? String(value);
}

function nodeIdFromDeviceId(deviceId) {
  const normalized = String(deviceId).replace(/^zwave:/, "");
  const nodeId = Number(normalized);
  if (!Number.isInteger(nodeId) || nodeId < 1) throw new TypeError(`Invalid Z-Wave node ID: ${deviceId}`);
  return nodeId;
}

const UNREACHABLE_HINT =
  "Check that the device is powered and in range, then use Rebuild routes or re-interview it.";

// ZWaveError codes that mean "the command never made it to the device".
// Everything else keeps bubbling up as an unexpected failure.
const DELIVERY_FAILURES = new Map([
  [ZWaveErrorCodes.Controller_Timeout, { status: 504, message: "The controller timed out while sending the command" }],
  [ZWaveErrorCodes.Controller_NodeTimeout, { status: 504, message: "The device did not respond in time" }],
  [ZWaveErrorCodes.Controller_MessageDropped, { status: 502, message: "The controller dropped the command" }],
  [ZWaveErrorCodes.Controller_ResponseNOK, { status: 502, message: "The controller rejected the command" }],
  [ZWaveErrorCodes.Controller_CallbackNOK, { status: 502, message: "The device did not acknowledge the command" }],
  [
    ZWaveErrorCodes.Controller_Jammed,
    { status: 503, message: "The Z-Wave radio is jammed by interference", hint: "Retry once the mesh is quiet again." },
  ],
  [ZWaveErrorCodes.Controller_MessageExpired, { status: 504, message: "The command expired before it was delivered" }],
  [ZWaveErrorCodes.Controller_CommandError, { status: 502, message: "The device reported a command error" }],
  [ZWaveErrorCodes.Controller_NodeRemoved, { status: 410, message: "The device was removed from the network" }],
  [ZWaveErrorCodes.Controller_NodeNotFound, { status: 404, message: "The device is no longer part of the network" }],
  [ZWaveErrorCodes.Controller_EndpointNotFound, { status: 404, message: "That endpoint does not exist on the device" }],
  [
    ZWaveErrorCodes.Controller_NotSupported,
    { status: 400, message: "The device does not support that command", hint: null },
  ],
]);

// Non-success results from node.setValue(): the driver accepted the call but
// the value was never applied.
const SET_VALUE_FAILURES = new Map([
  [SetValueStatus.NoDeviceSupport, { status: 400, message: "The device does not support that value", hint: null }],
  [SetValueStatus.NotImplemented, { status: 400, message: "That command class is not implemented", hint: null }],
  [SetValueStatus.InvalidValue, { status: 400, message: "The value is out of range for this device", hint: null }],
  [SetValueStatus.EndpointNotFound, { status: 404, message: "That endpoint does not exist on the device", hint: null }],
  [SetValueStatus.Fail, { status: 502, message: "The device refused the value" }],
]);

function isZWaveError(error) {
  return Boolean(error) && (error.name === "ZWaveError" || Number.isInteger(error.code));
}

/** Translate driver/device failures into actionable HTTP errors. */
export function toZwaveCommandError(error, nodeId) {
  if (!isZWaveError(error)) return error;
  const mapped = DELIVERY_FAILURES.get(error.code);
  if (!mapped) return error;
  return new DeviceCommandError(`Z-Wave node ${nodeId}: ${mapped.message}`, {
    status: mapped.status,
    code: `ZW${String(error.code).padStart(4, "0")}`,
    hint: mapped.hint === null ? undefined : mapped.hint || UNREACHABLE_HINT,
    cause: error,
  });
}


export class ZWaveAdapter {
  constructor(config, dependencies = {}) {
    this.config = config;
    this.listPorts = dependencies.listPorts;
    this.DriverClass = dependencies.DriverClass || Driver;
    this.driver = null;
    this.stopping = false;
    this.restartTimer = null;
    this.restartDelay = 2000;
    this.pendingPrompt = null;
    this.interviewingNodes = new Set();
    this.manualInterviews = new Map();
    this.activeControllerOperation = null;
    this.recovery = null;
  }

  async start() {
    if (!this.config.enabled) {
      setControllerState("zwave", { status: "disabled", operation: null });
      return;
    }
    if (this.driver) return;

    this.stopping = false;
    setControllerState("zwave", {
      status: "starting",
      operation: null,
      port: null,
      error: null,
    });
    await mkdir(this.config.cacheDir, { recursive: true });

    const options = {
      storage: {
        cacheDir: this.config.cacheDir,
        throttle: "normal",
      },
      securityKeys: this.config.securityKeys,
      securityKeysLongRange: this.config.securityKeysLongRange,
      emitValueUpdateAfterSetValue: true,
      inclusionUserCallbacks: this.createInclusionCallbacks(),
      logConfig: {
        enabled: process.env.ZWAVE_LOG_ENABLED === "true",
        level: process.env.ZWAVE_LOG_LEVEL || "info",
        logToFile: false,
      },
      rf: { preferLRRegion: this.config.preferLongRange },
    };
    if (this.config.rfRegion) {
      const region = RFRegion[this.config.rfRegion];
      if (typeof region !== "number") {
        const error = new Error(`Unknown Z-Wave RF region: ${this.config.rfRegion}`);
        setControllerState("zwave", { status: "error", error: error.message });
        throw error;
      }
      options.rf.region = region;
    }

    let driver;
    try {
      const usb = await locateRadio(this.config, this.listPorts);
      if (this.stopping) return;
      setControllerState("zwave", { port: usb.path });
      driver = new this.DriverClass(usb.path, options);
      this.driver = driver;
      this.attachDriverEvents(driver);
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Timed out waiting for Z-Wave controller interview")), 120000);
        timeout.unref?.();
        driver.once("driver ready", () => {
          clearTimeout(timeout);
          resolve();
        });
        driver.start().catch((error) => {
          clearTimeout(timeout);
          reject(error);
        });
      });
      if (this.stopping || this.driver !== driver) return;
      this.attachControllerEvents(driver.controller);
      const activeNodeIds = new Set();
      for (const node of driver.controller.nodes.values()) {
        if (node.id === driver.controller.ownNodeId) continue;
        activeNodeIds.add(String(node.id));
        this.hydrateNode(node);
      }
      reconcileDevices("zwave", activeNodeIds);
      await usb.remember?.();
      if (this.stopping || this.driver !== driver) return;
      this.restartDelay = 2000;
      setControllerState("zwave", {
        status: "ready",
        operation: null,
        error: null,
        homeId: driver.controller.homeId,
        ownNodeId: driver.controller.ownNodeId,
        firmwareVersion: driver.controller.firmwareVersion,
        sdkVersion: driver.controller.sdkVersion,
        rfRegion: enumLabel(RFRegion, driver.controller.rfRegion),
        inclusionState: enumLabel(InclusionState, driver.controller.inclusionState),
      });
      if (!this.restartTimer) {
        this.recovery = startDeadNodeRecovery(
          driver.controller,
          () => Boolean(this.activeControllerOperation || this.interviewingNodes.size),
          this.config.retryDeadNodes !== false
        );
      }
    } catch (error) {
      if (this.stopping) return;
      if (driver && this.driver !== driver) return;
      this.driver = null;
      try {
        await driver?.destroy();
      } catch {
        // The serial connection may never have opened.
      }
      setControllerState("zwave", { status: "error", error: error.message });
      this.scheduleRestart();
      throw error;
    }
  }

  attachDriverEvents(driver) {
    driver.on("error", (error) => {
      console.error("[zwave] driver error:", error);
      setControllerState("zwave", { status: "error", error: error.message });
      this.scheduleRestart();
    });
    driver.on("all nodes ready", () => setControllerState("zwave", { allNodesReady: true }));
    driver.on("node value added", (node, args) => this.updateValue(node, args));
    driver.on("node value updated", (node, args) => this.updateValue(node, args));
    driver.on("node metadata updated", (node, args) => this.updateValue(node, args));
    driver.on("node value notification", (node, args) => this.updateValue(node, args, args.value));
    driver.on("node value removed", (node, args) => removeZwaveValue(node.id, args));
    for (const event of ["node ready", "node wake up", "node sleep", "node dead", "node alive"]) {
      driver.on(event, (node) => this.hydrateNode(node));
    }
    driver.on("node interview started", (node) => {
      this.interviewingNodes.add(node.id);
      this.hydrateNode(node, { interviewStatus: "started" });
    });
    driver.on("node interview completed", (node) => {
      this.interviewingNodes.delete(node.id);
      this.finishInterviewLog(node.id, "responded");
      this.hydrateNode(node, { interviewStatus: "complete", interviewError: null });
    });
    driver.on("node interview failed", (node, args) => {
      this.interviewingNodes.delete(node.id);
      if (args.isFinal !== false) this.finishInterviewLog(node.id, "error");
      this.hydrateNode(node, { interviewStatus: "failed", interviewError: args.errorMessage });
    });
  }

  attachControllerEvents(controller) {
    controller.on("inclusion started", () => {
      this.activeControllerOperation = "inclusion";
      setControllerState("zwave", { operation: "inclusion" });
    });
    controller.on("exclusion started", () => {
      this.activeControllerOperation = "exclusion";
      setControllerState("zwave", { operation: "exclusion" });
    });
    controller.on("inclusion stopped", () => this.finishOperation());
    controller.on("exclusion stopped", () => this.finishOperation());
    controller.on("inclusion failed", () => this.finishOperation("Inclusion failed"));
    controller.on("exclusion failed", () => this.finishOperation("Exclusion failed"));
    controller.on("inclusion state changed", (state) =>
      setControllerState("zwave", { inclusionState: enumLabel(InclusionState, state) })
    );
    controller.on("node added", (node, result) => {
      this.hydrateNode(node, { inclusionResult: toJsonSafe(result) });
      this.finishOperation();
    });
    controller.on("node removed", (node) => {
      this.finishInterviewLog(node.id, "cancelled");
      removeDevice("zwave", String(node.id));
      this.finishOperation();
    });
    controller.on("status changed", (status) =>
      setControllerState("zwave", { controllerStatus: enumLabel(ControllerStatus, status) })
    );
    controller.on("rebuild routes progress", (progress) =>
      setControllerState("zwave", { operation: "rebuild-routes", rebuildProgress: toJsonSafe(progress) })
    );
    controller.on("rebuild routes done", (result) =>
      setControllerState("zwave", { operation: null, rebuildResult: toJsonSafe(result) })
    );
  }

  scheduleRestart() {
    this.recovery?.stop();
    this.recovery = null;
    if (this.stopping || this.restartTimer || !this.config.enabled) return;
    const delay = this.restartDelay;
    this.restartDelay = Math.min(this.restartDelay * 2, 60000);
    this.restartTimer = setTimeout(async () => {
      this.restartTimer = null;
      this.resolvePrompt(false);
      this.interviewingNodes.clear();
      for (const id of this.manualInterviews.keys()) this.finishInterviewLog(id, "cancelled");
      this.activeControllerOperation = null;
      setControllerState("zwave", { operation: null, prompt: null });
      const oldDriver = this.driver;
      this.driver = null;
      if (oldDriver) {
        try {
          await oldDriver.destroy();
        } catch {
          // The serial connection is already gone.
        }
      }
      try {
        if (!this.stopping) await this.start();
      } catch (error) {
        console.error(`[zwave] reconnect failed: ${error.message}`);
      }
    }, delay);
    this.restartTimer.unref?.();
  }

  createInclusionCallbacks() {
    return {
      grantSecurityClasses: (requested) => this.createPrompt("grant-security-classes", requested),
      validateDSKAndEnterPIN: (dsk) => this.createPrompt("validate-dsk", { dsk }),
      abort: () => this.resolvePrompt(false),
    };
  }

  createPrompt(type, data) {
    this.resolvePrompt(false);
    return new Promise((resolve) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => this.resolvePrompt(false), 120000);
      timer.unref?.();
      this.pendingPrompt = { id, type, data, resolve, timer };
      setControllerState("zwave", {
        operation: "inclusion",
        prompt: toJsonSafe({ id, type, ...data }),
      });
    });
  }

  resolvePrompt(value) {
    if (!this.pendingPrompt) return false;
    clearTimeout(this.pendingPrompt.timer);
    const { resolve } = this.pendingPrompt;
    this.pendingPrompt = null;
    setControllerState("zwave", { prompt: null });
    resolve(value);
    return true;
  }

  respondToInclusion({ promptId, accept, pin, securityClasses, clientSideAuth }) {
    const prompt = this.pendingPrompt;
    if (!prompt || prompt.id !== promptId) throw new Error("Inclusion prompt is no longer active");
    if (!accept) {
      this.resolvePrompt(false);
      return { accepted: false };
    }
    if (prompt.type === "validate-dsk") {
      if (!/^\d{5}$/.test(String(pin || ""))) throw new TypeError("The Z-Wave DSK PIN must contain exactly five digits");
      this.resolvePrompt(String(pin));
    } else {
      const requested = prompt.data;
      const selected = securityClasses ?? requested.securityClasses;
      if (!Array.isArray(selected) || selected.some((entry) => !requested.securityClasses.includes(entry))) {
        throw new TypeError("Granted security classes must be a subset of those requested");
      }
      this.resolvePrompt({
        securityClasses: selected,
        clientSideAuth: Boolean(clientSideAuth && requested.clientSideAuth),
      });
    }
    return { accepted: true };
  }

  finishOperation(error = null) {
    this.resolvePrompt(false);
    this.activeControllerOperation = null;
    setControllerState("zwave", { operation: null, prompt: null, operationError: error });
  }

  assertControllerIdle() {
    if (this.activeControllerOperation) {
      throw new HttpError(`Z-Wave controller is busy with ${this.activeControllerOperation}`, {
        status: 409,
        code: "ZW_CONTROLLER_BUSY",
      });
    }
  }

  async runControllerOperation(name, operation) {
    this.assertControllerIdle();
    this.activeControllerOperation = name;
    setControllerState("zwave", { operation: name, operationError: null });
    try {
      return await operation();
    } finally {
      if (this.activeControllerOperation === name) {
        this.activeControllerOperation = null;
        setControllerState("zwave", { operation: null });
      }
    }
  }

  hydrateNode(node, extra = {}) {
    const deviceConfig = node.deviceConfig;
    const device = upsertDevice("zwave", String(node.id), {
      name: node.name || deviceConfig?.label || `Z-Wave node ${node.id}`,
      manufacturer: deviceConfig?.manufacturer,
      model: deviceConfig?.label,
      manufacturerId: node.manufacturerId,
      productType: node.productType,
      productId: node.productId,
      firmwareVersion: node.firmwareVersion,
      location: node.location,
      status: enumLabel(NodeStatus, node.status),
      availability: [NodeStatus.Alive, NodeStatus.Awake].includes(node.status) ? "online" : enumLabel(NodeStatus, node.status).toLowerCase(),
      interviewStatus: node.ready ? "complete" : enumLabel(InterviewStage, node.interviewStage).toLowerCase(),
      ready: node.ready,
      lastSeen: node.lastSeen,
      ...extra,
    });
    for (const valueId of node.getDefinedValueIDs()) {
      const metadata = node.getValueMetadata(valueId);
      if (metadata.secret) continue;
      updateZwaveValue(node.id, valueId, node.getValue(valueId), metadata);
    }
    return device;
  }

  updateValue(node, args, eventValue) {
    const metadata = node.getValueMetadata(args);
    if (metadata.secret) return;
    const value = eventValue !== undefined ? eventValue : args.newValue ?? node.getValue(args);
    updateZwaveValue(node.id, args, value, metadata);
  }

  get controller() {
    if (!this.driver) throw new HttpError("Z-Wave controller is not ready", { status: 503, code: "ZW_NOT_READY" });
    return this.driver.controller;
  }

  getNode(deviceId) {
    const nodeId = nodeIdFromDeviceId(deviceId);
    const node = this.controller.nodes.get(nodeId);
    if (!node) throw new HttpError(`Unknown Z-Wave node: ${nodeId}`, { status: 404 });
    return node;
  }

  async sendCommand(deviceId, valueId, value, options) {
    this.assertControllerIdle();
    if (!valueId || typeof valueId !== "object") throw new TypeError("A structured Z-Wave valueId is required");
    const node = this.getNode(deviceId);
    const normalized = {
      commandClass: Number(valueId.commandClass),
      endpoint: Number(valueId.endpoint ?? 0),
      property: valueId.property,
      ...(valueId.propertyKey != null ? { propertyKey: valueId.propertyKey } : {}),
    };
    if (!Number.isInteger(normalized.commandClass) || normalized.property == null) {
      throw new TypeError("valueId.commandClass and valueId.property are required");
    }
    const metadata = node.getValueMetadata(normalized);
    if (!metadata.writeable) throw new HttpError("This Z-Wave value is read-only", { status: 400 });

    // Fail fast on nodes the driver already knows are unreachable; retrying
    // them only stalls the send queue.
    if (node.status === NodeStatus.Dead) {
      throw new DeviceCommandError(`Z-Wave node ${node.id} is marked dead and cannot be reached`, {
        status: 502,
        code: "ZW_NODE_DEAD",
        hint: UNREACHABLE_HINT,
      });
    }

    let result;
    try {
      result = await node.setValue(normalized, value, options);
    } catch (error) {
      throw toZwaveCommandError(error, node.id);
    }

    // zwave-js >= 12 reports non-throwing failures through the result status.
    const status = typeof result === "object" && result ? result.status : undefined;
    const failure = status != null ? SET_VALUE_FAILURES.get(status) : undefined;
    if (failure) {
      throw new DeviceCommandError(`Z-Wave node ${node.id}: ${failure.message}`, {
        status: failure.status,
        code: `ZW_SET_${enumLabel(SetValueStatus, status).toUpperCase()}`,
        hint: failure.hint === null ? undefined : failure.hint || UNREACHABLE_HINT,
      });
    }

    return { accepted: true, queued: status === SetValueStatus.Working, result: toJsonSafe(result) };
  }

  async beginInclusion() {
    this.assertControllerIdle();
    this.activeControllerOperation = "inclusion";
    try {
      const started = await this.controller.beginInclusion({ strategy: InclusionStrategy.Default });
      if (!started) throw new Error("A Z-Wave inclusion or exclusion operation is already active");
      setControllerState("zwave", { operation: "inclusion", operationError: null });
      return { started: true };
    } catch (error) {
      this.activeControllerOperation = null;
      throw error;
    }
  }

  async beginExclusion() {
    this.assertControllerIdle();
    this.activeControllerOperation = "exclusion";
    try {
      const started = await this.controller.beginExclusion({ strategy: ExclusionStrategy.Unprovision });
      if (!started) throw new Error("A Z-Wave inclusion or exclusion operation is already active");
      setControllerState("zwave", { operation: "exclusion", operationError: null });
      return { started: true };
    } catch (error) {
      this.activeControllerOperation = null;
      throw error;
    }
  }

  async stopOperation() {
    if (!["inclusion", "exclusion"].includes(this.activeControllerOperation)) {
      throw new Error("No Z-Wave inclusion or exclusion operation is active");
    }
    this.resolvePrompt(false);
    const controller = this.controller;
    const stopped =
      controller.inclusionState === InclusionState.Excluding
        ? await controller.stopExclusion()
        : await controller.stopInclusion();
    this.finishOperation();
    return { stopped };
  }

  finishInterviewLog(id, outcome) {
    if (!this.manualInterviews.has(id)) return;
    recordRecovery("zwave", `zwave:${id}`, "manual", "interview", outcome, this.manualInterviews.get(id));
    this.manualInterviews.delete(id);
  }

  interview(deviceId) {
    const node = this.getNode(deviceId);
    if (this.interviewingNodes.has(node.id)) throw new Error(`Z-Wave node ${node.id} is already being interviewed`);
    this.interviewingNodes.add(node.id);
    this.manualInterviews.set(node.id, Date.now());
    node.refreshInfo().catch((error) => {
      this.finishInterviewLog(node.id, "error");
      this.interviewingNodes.delete(node.id);
      this.hydrateNode(node, { interviewStatus: "failed", interviewError: error.message });
    });
    this.hydrateNode(node, { interviewStatus: "started", interviewError: null });
    return { accepted: true };
  }

  rebuildRoutes(deviceId) {
    const nodeId = nodeIdFromDeviceId(deviceId);
    this.assertControllerIdle();
    const startedAt = Date.now();
    const log = outcome => recordRecovery("zwave", `zwave:${nodeId}`, "manual", "route rebuild", outcome, startedAt);
    this.activeControllerOperation = "rebuild-routes";
    setControllerState("zwave", { operation: "rebuild-routes", operationError: null });
    void this.controller
      .rebuildNodeRoutes(nodeId)
      .then((rebuilt) => {
        log(rebuilt ? "responded" : "error");
        setControllerState("zwave", { rebuildResult: { [nodeId]: rebuilt } });
      })
      .catch((error) => {
        log("error");
        console.error(`[zwave] route rebuild failed for node ${nodeId}: ${error.message}`);
        setControllerState("zwave", { operationError: error.message });
      })
      .finally(() => {
        if (this.activeControllerOperation === "rebuild-routes") {
          this.activeControllerOperation = null;
          setControllerState("zwave", { operation: null });
        }
      });
    return { accepted: true };
  }

  async removeFailed(deviceId) {
    const nodeId = nodeIdFromDeviceId(deviceId);
    return this.runControllerOperation("remove-failed-node", async () => {
      await this.controller.removeFailedNode(nodeId);
      removeDevice("zwave", String(nodeId));
      return { removed: true };
    });
  }

  async backup() {
    return this.runControllerOperation("backup", async () => {
      setControllerState("zwave", { backupProgress: 0 });
      const bytes = await this.controller.backupNVMRaw((read, total) =>
        setControllerState("zwave", { backupProgress: total ? Math.round((read / total) * 100) : 0 })
      );
      await mkdir(path.dirname(this.config.backupPath), { recursive: true });
      const temporaryPath = `${this.config.backupPath}.${process.pid}.${randomUUID()}.tmp`;
      const handle = await open(temporaryPath, "w", 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      try {
        await copyFile(this.config.backupPath, `${this.config.backupPath}.previous`);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      await rename(temporaryPath, this.config.backupPath);
      return { path: this.config.backupPath, bytes: bytes.length };
    });
  }

  async restore(confirm) {
    if (confirm !== "RESTORE") throw new Error("Z-Wave restore requires confirm='RESTORE'");
    return this.runControllerOperation("restore", async () => {
      const bytes = await readFile(this.config.backupPath);
      setControllerState("zwave", { restoreProgress: 0 });
      await this.controller.restoreNVM(
        bytes,
        (read, total) => setControllerState("zwave", { restoreProgress: total ? Math.round((read / total) * 50) : 0 }),
        (written, total) =>
          setControllerState("zwave", { restoreProgress: total ? 50 + Math.round((written / total) * 50) : 50 })
      );
      return { restored: true };
    });
  }

  async stop() {
    this.stopping = true;
    this.recovery?.stop();
    this.recovery = null;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.resolvePrompt(false);
    this.interviewingNodes.clear();
    for (const id of this.manualInterviews.keys()) this.finishInterviewLog(id, "cancelled");
    this.activeControllerOperation = null;
    const driver = this.driver;
    this.driver = null;
    if (driver) await driver.destroy();
    setControllerState("zwave", { status: "stopped", operation: null, prompt: null });
  }
}


