import { listDevices, removeDevice, setControllerState, updateMatterState, upsertDevice } from "../devices/store.js";

function normalizeDeviceId(deviceId) {
  const normalized = String(deviceId || "").replace(/^matter:/, "").trim();
  if (!normalized) throw new TypeError("Matter deviceId is required");
  return normalized;
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export class MatterAdapter {
  constructor(config = {}, dependencies = {}) {
    this.config = config;
    this.dependencies = dependencies;
    this.sdk = null;
    this.controller = null;
    this.running = false;
    this.refreshTimer = null;
    this.restartPromise = null;
  }

  wrapProtocolError(error, action) {
    const message = String(error?.message || error || "Unknown error");
    let hint = "";
    if (/passcode|pairing/i.test(message)) hint = " Verify the setup code/passcode and discriminator.";
    else if (/timeout|discover|discovery|not found/i.test(message)) hint = " Keep the device in pairing mode and retry discovery/commissioning.";
    else if (/network|socket|address|mdns/i.test(message)) hint = " Confirm the host network and mDNS/UDP availability.";
    const wrapped = new Error(`Matter ${action} failed: ${message}${hint}`);
    wrapped.cause = error;
    return wrapped;
  }

  async loadSdk() {
    if (this.sdk) return this.sdk;
    if (this.dependencies.sdk) {
      this.sdk = this.dependencies.sdk;
      return this.sdk;
    }
    this.sdk = await import("@matter/main");
    return this.sdk;
  }

  buildStorageId() {
    return this.config.storageId || "cora-matter-controller";
  }

  nodeId(node) {
    const id = node?.id || node?.identity || node?.stateOf?.()?.peerAddress?.nodeId;
    if (id == null) return "unknown";
    return String(id).replace(/^matter:/, "");
  }

  nodeSummary(node) {
    const commissioning =
      this.sdk?.CommissioningClient &&
      (node?.maybeStateOf?.(this.sdk.CommissioningClient) ||
        (() => {
          try {
            return node?.stateOf?.(this.sdk.CommissioningClient);
          } catch {
            return undefined;
          }
        })());
    return {
      id: this.nodeId(node),
      nodeId: commissioning?.peerAddress?.nodeId != null ? String(commissioning.peerAddress.nodeId) : undefined,
      vendorId: commissioning?.vendorId,
      productId: commissioning?.productId,
      deviceName: commissioning?.deviceName,
      commissionedAt: commissioning?.commissionedAt,
      addresses: commissioning?.addresses || [],
      onlineAt: commissioning?.onlineAt,
      offlineAt: commissioning?.offlineAt,
      descriptor: commissioning,
    };
  }

  resolvePeer(deviceId) {
    const controller = this.assertReady();
    const normalized = normalizeDeviceId(deviceId);
    const peers = controller.peers;
    const byNormalized = peers?.get?.(normalized);
    if (byNormalized) return { normalized, node: byNormalized };
    const byMatterId = peers?.get?.(`matter:${normalized}`);
    if (byMatterId) return { normalized, node: byMatterId };
    return { normalized, node: null };
  }

  resolveEndpoint(node, endpointNumber) {
    const endpoint = Number.isInteger(Number(endpointNumber)) ? Number(endpointNumber) : 1;
    if (!node?.endpoints?.for) throw new Error("Matter node endpoint map is unavailable");
    return node.endpoints.for(endpoint);
  }

  async executeNativeCommand(node, payload, options = {}) {
    const endpoint = this.resolveEndpoint(node, payload.endpoint ?? options.endpoint ?? 1);
    const commands = endpoint.commands;
    const behavior = payload.behavior || payload.cluster;
    const command = payload.command;
    const input = isObject(payload.input) ? payload.input : payload.input ?? {};

    if (behavior && command) {
      const behaviorCommands = endpoint.commandsOf(behavior);
      const fn = behaviorCommands?.[command];
      if (typeof fn !== "function") {
        throw new Error(`Unknown Matter command ${behavior}.${command}`);
      }
      return fn(input);
    }

    // Convenience mapper: { on: true|false } -> OnOff cluster commands.
    if (typeof payload.on === "boolean") {
      const onOff = commands?.onOff;
      if (!onOff) throw new Error("OnOff cluster is unavailable on this endpoint");
      if (payload.on) {
        if (typeof onOff.on === "function") {
          try {
            return onOff.on({});
          } catch {
            return onOff.on();
          }
        }
      } else {
        if (typeof onOff.off === "function") {
          try {
            return onOff.off({});
          } catch {
            return onOff.off();
          }
        }
      }
      throw new Error("OnOff command methods are unavailable");
    }

    // Convenience mapper: { level: 0..254 } -> LevelControl cluster command.
    if (Number.isFinite(Number(payload.level))) {
      const levelControl = commands?.levelControl;
      if (!levelControl) throw new Error("LevelControl cluster is unavailable on this endpoint");
      const level = Math.max(0, Math.min(254, Number(payload.level)));
      const transitionTime = Number.isInteger(Number(payload.transitionTime)) ? Number(payload.transitionTime) : 0;
      const moveToLevelWithOnOff = levelControl.moveToLevelWithOnOff;
      const moveToLevel = levelControl.moveToLevel;
      if (typeof moveToLevelWithOnOff === "function") {
        return moveToLevelWithOnOff({ level, transitionTime, optionsMask: {}, optionsOverride: {} });
      }
      if (typeof moveToLevel === "function") {
        return moveToLevel({ level, transitionTime, optionsMask: {}, optionsOverride: {} });
      }
      throw new Error("LevelControl moveToLevel command is unavailable");
    }

    throw new Error("Unsupported Matter payload. Provide behavior+command or on/level convenience fields.");
  }

  registerNode(node, extraState = {}) {
    const summary = this.nodeSummary(node);
    const radioId = summary.id;
    const mergedState = {
      nodeId: summary.nodeId,
      vendorId: summary.vendorId,
      productId: summary.productId,
      deviceName: summary.deviceName,
      commissionedAt: summary.commissionedAt,
      onlineAt: summary.onlineAt,
      offlineAt: summary.offlineAt,
      addresses: summary.addresses,
      ...extraState,
    };
    upsertDevice("matter", radioId, {
      name: summary.deviceName || `Matter ${radioId}`,
      state: mergedState,
      capabilities: ["commission", "discover", "command"],
    });
    return summary;
  }

  reconcileKnownPeers(knownIds) {
    for (const device of listDevices("matter")) {
      if (!device.state?.knownPeer) continue;
      if (knownIds.has(device.radioId)) continue;
      updateMatterState(
        device.radioId,
        { knownPeer: false, disconnectedAt: Date.now() },
        { source: "sdk-reconcile" }
      );
    }
  }

  clearRefreshTimer() {
    if (!this.refreshTimer) return;
    clearInterval(this.refreshTimer);
    this.refreshTimer = null;
  }

  scheduleRefreshLoop() {
    this.clearRefreshTimer();
    const intervalSeconds = Math.max(5, Math.min(Number(this.config.refreshIntervalSeconds || 30), 600));
    this.refreshTimer = setInterval(() => {
      this.refreshNodes().catch(async (error) => {
        setControllerState("matter", {
          lastRefreshError: String(error?.message || error),
          lastRefreshAt: Date.now(),
        });
        await this.restartControllerIfNeeded(error).catch(() => {});
      });
    }, intervalSeconds * 1000);
  }

  async restartControllerIfNeeded(error) {
    if (!this.running || this.dependencies.controller) return;
    const message = String(error?.message || "").toLowerCase();
    if (!message.includes("ready") && !message.includes("closed") && !message.includes("socket") && !message.includes("network")) {
      return;
    }
    if (this.restartPromise) return this.restartPromise;
    this.restartPromise = (async () => {
      try {
        const previous = this.controller;
        this.controller = null;
        if (previous) await previous.close();
        const sdk = await this.loadSdk();
        const ServerNode = this.dependencies.ServerNodeClass || sdk.ServerNode;
        const next = await ServerNode.create({ id: this.buildStorageId() });
        await next.start();
        this.controller = next;
        setControllerState("matter", {
          status: "ready",
          error: null,
          operation: null,
          recoveredAt: Date.now(),
        });
        await this.refreshNodes();
      } finally {
        this.restartPromise = null;
      }
    })();
    return this.restartPromise;
  }

  assertReady() {
    if (!this.running || !this.controller) throw new Error("Matter controller is not ready");
    return this.controller;
  }

  normalizeTimeout(seconds, fallback = 15) {
    const parsed = Number(seconds);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.max(1, Math.min(parsed, 300));
  }

  async start() {
    if (!this.config.enabled) {
      setControllerState("matter", { status: "disabled", operation: null });
      return;
    }
    const sdk = await this.loadSdk();
    const ServerNode = this.dependencies.ServerNodeClass || sdk.ServerNode;
    const controller = this.dependencies.controller || (await ServerNode.create({ id: this.buildStorageId() }));
    await controller.start();

    this.controller = controller;
    this.running = true;
    setControllerState("matter", {
      status: "ready",
      operation: null,
      bridge: this.config.bridge,
      mode: this.config.mode || "sdk",
      storageId: this.buildStorageId(),
      refreshIntervalSeconds: Number(this.config.refreshIntervalSeconds || 30),
    });

    for (const seed of this.config.seedDevices || []) {
      if (!seed?.id) continue;
      upsertDevice("matter", seed.id, {
        name: seed.name || `Matter ${seed.id}`,
        state: seed.state || {},
        capabilities: seed.capabilities || [],
      });
    }

    await this.refreshNodes();
    this.scheduleRefreshLoop();
  }

  async stop() {
    const controller = this.controller;
    this.controller = null;
    this.running = false;
    this.clearRefreshTimer();
    if (controller && !this.dependencies.controller) {
      await controller.close();
    }
    setControllerState("matter", { status: "stopped", operation: null });
  }

  async sendCommand(deviceId, payload, options = {}) {
    this.assertReady();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("Matter payload must be an object");
    }
    const radioId = normalizeDeviceId(deviceId);
    const { node } = this.resolvePeer(radioId);

    // If this device is part of the live SDK peer set, execute a native Matter command.
    if (node) {
      const result = await this.executeNativeCommand(node, payload, options);
      const next = updateMatterState(
        radioId,
        {
          ...payload,
          _lastCommandAt: Date.now(),
          _nativeLastCommandAt: Date.now(),
        },
        { source: "command-native", options }
      );
      return { accepted: true, device: next.id, options, native: true, result };
    }

    // Fallback for bridge-fed virtual devices not yet known to the SDK peer map.
    const next = updateMatterState(radioId, { ...payload, _lastCommandAt: Date.now() }, { source: "command-virtual", options });
    return { accepted: true, device: next.id, options, native: false };
  }

  async ingestState(deviceId, state, metadata = {}) {
    this.assertReady();
    if (!state || typeof state !== "object" || Array.isArray(state)) {
      throw new TypeError("Matter state must be an object");
    }
    const radioId = normalizeDeviceId(deviceId);
    const next = updateMatterState(radioId, state, metadata);
    return { accepted: true, device: next.id };
  }

  async refreshNodes() {
    const peers = await this.listNodes();
    const summaries = peers.map((peer) => this.registerNode(peer, { knownPeer: true, lastSeenAt: Date.now() }));
    this.reconcileKnownPeers(new Set(summaries.map((summary) => summary.id)));
    setControllerState("matter", { lastRefreshAt: Date.now(), lastRefreshError: null });
    return peers.map((peer) => this.nodeSummary(peer));
  }

  async listNodes() {
    const controller = this.assertReady();
    if (!controller.peers) return [];
    return [...controller.peers];
  }

  async discover({ timeoutSeconds = 10 } = {}) {
    const controller = this.assertReady();
    const sdk = await this.loadSdk();
    const timeout = sdk.Seconds ? sdk.Seconds(this.normalizeTimeout(timeoutSeconds, 10)) : this.normalizeTimeout(timeoutSeconds, 10);
    setControllerState("matter", { operation: "discover" });
    try {
      const discovery = controller.peers.discover({ timeout });
      const peers = await discovery;
      const mapped = peers.map((peer) => this.registerNode(peer, { discovered: true }));
      return { discovered: mapped };
    } catch (error) {
      throw this.wrapProtocolError(error, "discovery");
    } finally {
      setControllerState("matter", { operation: null });
    }
  }

  async commission(options = {}) {
    const controller = this.assertReady();
    const sdk = await this.loadSdk();
    const timeout = sdk.Seconds
      ? sdk.Seconds(this.normalizeTimeout(options.timeoutSeconds, 60))
      : this.normalizeTimeout(options.timeoutSeconds, 60);

    const request = { timeout };
    if (options.id) request.id = String(options.id);
    if (options.pairingCode) request.pairingCode = String(options.pairingCode);
    if (!request.pairingCode) {
      const passcode = Number(options.passcode);
      if (!Number.isInteger(passcode) || passcode <= 0) {
        throw new TypeError("Matter commissioning requires pairingCode or numeric passcode");
      }
      request.passcode = passcode;
      if (options.discriminator != null) {
        const discriminator = Number(options.discriminator);
        if (!Number.isInteger(discriminator) || discriminator < 0) {
          throw new TypeError("discriminator must be a non-negative integer");
        }
        request.discriminator = discriminator;
      }
    }

    setControllerState("matter", { operation: "commission" });
    try {
      const node = await controller.peers.commission(request);
      const summary = this.registerNode(node, { commissioned: true, commissionedAt: Date.now() });
      return { commissioned: summary };
    } catch (error) {
      throw this.wrapProtocolError(error, "commissioning");
    } finally {
      setControllerState("matter", { operation: null });
    }
  }

  async decommission(deviceId, { force = false } = {}) {
    const controller = this.assertReady();
    const normalized = normalizeDeviceId(deviceId);
    const node = controller.peers.get(normalized) || controller.peers.get(`matter:${normalized}`);
    if (!node) {
      if (!force) throw new Error(`Unknown Matter node: ${deviceId}`);
      const removedVirtual = removeDevice("matter", normalized);
      return { removed: removedVirtual, id: normalized, force: true, virtualOnly: true };
    }
    if (force) await node.delete();
    else await node.decommission();
    removeDevice("matter", normalized);
    return { removed: true, id: normalized, force: Boolean(force) };
  }
}

