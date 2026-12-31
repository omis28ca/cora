import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { InterviewStage, NodeStatus, SetValueStatus, ZWaveErrorCodes } from "zwave-js";

import { loadConfig } from "../src/config.js";
import {
  configureDevicePersistence,
  getDevice,
  getSnapshot,
  makeDeviceId,
  resetDeviceStore,
  setDeviceAlias,
  setControllerState,
  upsertDevice,
  updateDeviceState,
  updateZwaveValue,
  valueIdToKey,
} from "../src/devices/store.js";
import { ZigbeeAdapter } from "../src/protocols/zigbee.js";
import { ZWaveAdapter } from "../src/protocols/zwave.js";
import { MqttAdapter } from "../src/protocols/mqtt.js";
import { MatterAdapter } from "../src/protocols/matter.js";
import { BleAdapter } from "../src/protocols/ble.js";
import { configureProtocols } from "../src/protocols/index.js";
import { compare, evaluateEvent } from "../src/rules/engine.js";
import {
  configureRulesPath,
  configureRulesRepository,
  createRule,
  listRules,
  readRulesFileForMigration,
} from "../src/rules/store.js";
import { createApp } from "../src/index.js";
import { createSqlitePersistence } from "../src/persistence/sqlite.js";
import { setPersistence } from "../src/persistence/index.js";

function radioConfig(overrides = {}) {
  return {
    enabled: true,
    port: "mock",
    adapter: "ember",
    baudRate: 115200,
    rtscts: false,
    channel: 15,
    panId: 0x1a62,
    networkKey: Buffer.alloc(16, 1),
    extendedPanId: Buffer.alloc(8, 2),
    databasePath: path.join(os.tmpdir(), "cora-test-zigbee", "database.db"),
    databaseBackupPath: path.join(os.tmpdir(), "cora-test-zigbee", "database.db.backup"),
    coordinatorBackupPath: path.join(os.tmpdir(), "cora-test-zigbee", "coordinator.json"),
    ...overrides,
  };
}

test.beforeEach(() => resetDeviceStore());

test("radio credentials are generated once and remain stable", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cora-config-"));
  try {
    const env = { DATA_DIR: directory, ZIGBEE_ENABLED: "false", ZWAVE_ENABLED: "false" };
    const first = await loadConfig(env);
    const second = await loadConfig(env);
    assert.equal(first.zigbee.networkKey.toString("hex"), second.zigbee.networkKey.toString("hex"));
    assert.equal(first.zwave.securityKeys.S2_AccessControl.length, 16);
    assert.equal(first.zwave.securityKeysLongRange.S2_AccessControl.length, 16);
    const persisted = JSON.parse(await readFile(path.join(directory, "radio-secrets.json"), "utf8"));
    assert.match(persisted.zigbeeNetworkKey, /^[0-9a-f]{32}$/);
    assert.match(persisted.zigbeeExtendedPanId, /^[0-9a-f]{16}$/);
    assert.match(persisted.zwaveLongRange.S2_Authenticated, /^[0-9a-f]{32}$/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("normalized store preserves Zigbee state and typed Z-Wave ValueIDs", () => {
  updateDeviceState("zigbee", "0x00124b", { state: "ON", brightness: 42 });
  const valueId = { commandClass: 37, endpoint: 0, property: "currentValue", propertyKey: 1 };
  updateZwaveValue(5, valueId, true, { type: "boolean", writeable: true });

  assert.equal(getDevice(makeDeviceId("zigbee", "0x00124b")).state.brightness, 42);
  const zwave = getDevice("zwave:5");
  assert.deepEqual(zwave.values[valueIdToKey(valueId)].valueId, valueId);
  assert.doesNotThrow(() => JSON.stringify(getSnapshot()));
});

test("Zigbee adapter runs fromZigbee and toZigbee converters", async () => {
  const endpoint = { ID: 1 };
  const device = {
    ieeeAddr: "0x00124b0000000001",
    type: "Router",
    interviewState: "SUCCESSFUL",
    endpoints: [endpoint],
    modelID: "TEST-LIGHT",
    manufacturerName: "Test",
    lastSeen: Date.now(),
    linkquality: 100,
    getEndpoint: (id) => (id === 1 ? endpoint : undefined),
  };
  const commandCalls = [];
  const definition = {
    vendor: "Test",
    model: "Light",
    description: "Mock light",
    generated: false,
    exposes: [{ type: "switch", property: "state", access: 7 }],
    fromZigbee: [
      {
        cluster: "genOnOff",
        type: "attributeReport",
        convert: (model, message) => ({ state: message.data.onOff ? "ON" : "OFF" }),
      },
    ],
    toZigbee: [
      {
        key: ["state"],
        convertSet: async (target, key, value) => {
          commandCalls.push({ target, key, value });
          return { state: { state: value } };
        },
      },
    ],
  };
  class FakeController extends EventEmitter {
    async start() { return "resumed"; }
    *getDevicesIterator(predicate) { if (!predicate || predicate(device)) yield device; }
    async getNetworkParameters() { return { panID: 0x1a62, channel: 15 }; }
    async getCoordinatorVersion() { return { type: "Ember", meta: {} }; }
    getPermitJoin() { return false; }
    getDeviceByIeeeAddr(id) { return id === device.ieeeAddr ? device : undefined; }
    getDevicesByType() { return []; }
    async stop() {}
  }
  const controller = new FakeController();
  const converters = {
    setLogger() {},
    findByDevice: async () => definition,
    postProcessConvertedFromZigbeeMessage() {},
    onEvent: async () => {},
  };
  const adapter = new ZigbeeAdapter(radioConfig(), {
    controllerFactory: () => controller,
    converters,
  });

  await adapter.start();
  controller.emit("message", {
    type: "attributeReport",
    cluster: "genOnOff",
    data: { onOff: 1 },
    device,
    endpoint,
    linkquality: 90,
    groupID: 0,
    meta: { rawData: Buffer.alloc(0) },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(getDevice(`zigbee:${device.ieeeAddr}`).state.state, "ON");

  await adapter.sendCommand(`zigbee:${device.ieeeAddr}`, { state: "OFF" });
  assert.equal(commandCalls.length, 1);
  assert.equal(commandCalls[0].value, "OFF");
  assert.equal(getDevice(`zigbee:${device.ieeeAddr}`).state.state, "OFF");
  await adapter.stop();
});

test("Z-Wave adapter hydrates values and awaits native setValue", async () => {
  const valueId = {
    commandClass: 37,
    commandClassName: "Binary Switch",
    endpoint: 0,
    property: "currentValue",
    propertyName: "Current value",
  };
  class FakeNode {
    constructor() {
      this.id = 5;
      this.name = "Test switch";
      this.status = NodeStatus.Alive;
      this.interviewStage = InterviewStage.Complete;
      this.ready = true;
      this.lastSeen = new Date();
      this.deviceConfig = { manufacturer: "Test", label: "Switch" };
      this.current = false;
    }
    getDefinedValueIDs() { return [valueId]; }
    getValueMetadata() { return { type: "boolean", readable: true, writeable: true, label: "Switch" }; }
    getValue() { return this.current; }
    async setValue(id, value) { this.current = value; return { status: "success" }; }
  }
  class FakeController extends EventEmitter {
    constructor(node) {
      super();
      this.nodes = new Map([[node.id, node]]);
      this.homeId = 123;
      this.ownNodeId = 1;
      this.inclusionState = 0;
    }
    async beginInclusion() { return true; }
    async beginExclusion() { return true; }
  }
  class FakeDriver extends EventEmitter {
    constructor(port, options) {
      super();
      this.options = options;
      this.node = new FakeNode();
      this.controller = new FakeController(this.node);
    }
    async start() { queueMicrotask(() => this.emit("driver ready")); }
    async destroy() {}
  }
  const directory = await mkdtemp(path.join(os.tmpdir(), "cora-zwave-"));
  try {
    const adapter = new ZWaveAdapter(
      {
        enabled: true,
        port: "mock",
        cacheDir: directory,
        backupPath: path.join(directory, "backup.nvm"),
        rfRegion: "",
        preferLongRange: false,
        securityKeys: {},
        securityKeysLongRange: {},
      },
      { DriverClass: FakeDriver }
    );
    await adapter.start();
    const stored = getDevice("zwave:5");
    assert.equal(stored.values[valueIdToKey(valueId)].value, false);
    const result = await adapter.sendCommand("zwave:5", valueId, true);
    assert.equal(result.accepted, true);
    assert.equal(adapter.driver.node.current, true);
    adapter.driver.emit("node value notification", adapter.driver.node, { ...valueId, value: false });
    assert.equal(getDevice("zwave:5").values[valueIdToKey(valueId)].value, false);
    assert.equal(adapter.driver.options.rf.preferLRRegion, false);
    assert.deepEqual(await adapter.beginInclusion(), { started: true });
    await adapter.stop();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Z-Wave command failures become actionable HTTP errors", async () => {
  const valueId = {
    commandClass: 37,
    commandClassName: "Binary Switch",
    endpoint: 0,
    property: "targetValue",
    propertyName: "Target value",
  };

  async function withAdapter(behaviour, assertions) {
    class FakeNode {
      constructor() {
        this.id = 7;
        this.name = "Porch switch";
        this.status = behaviour.status ?? NodeStatus.Alive;
        this.interviewStage = InterviewStage.Complete;
        this.ready = true;
        this.lastSeen = new Date();
        this.deviceConfig = { manufacturer: "Test", label: "Switch" };
      }
      getDefinedValueIDs() { return [valueId]; }
      getValueMetadata() { return { type: "boolean", readable: true, writeable: true, label: "Switch" }; }
      getValue() { return false; }
      async setValue() { return behaviour.setValue(); }
    }
    class FakeController extends EventEmitter {
      constructor(node) {
        super();
        this.nodes = new Map([[node.id, node]]);
        this.homeId = 321;
        this.ownNodeId = 1;
        this.inclusionState = 0;
      }
    }
    class FakeDriver extends EventEmitter {
      constructor() {
        super();
        this.node = new FakeNode();
        this.controller = new FakeController(this.node);
      }
      async start() { queueMicrotask(() => this.emit("driver ready")); }
      async destroy() {}
    }

    const directory = await mkdtemp(path.join(os.tmpdir(), "cora-zwave-err-"));
    try {
      const adapter = new ZWaveAdapter(
        {
          enabled: true,
          port: "mock",
          cacheDir: directory,
          backupPath: path.join(directory, "backup.nvm"),
          rfRegion: "",
          preferLongRange: false,
          securityKeys: {},
          securityKeysLongRange: {},
        },
        { DriverClass: FakeDriver }
      );
      await adapter.start();
      const failure = await adapter.sendCommand(behaviour.deviceId || "zwave:7", valueId, behaviour.value ?? true).then(
        () => null,
        (error) => error
      );
      assert.ok(failure, "sendCommand is expected to reject");
      assertions(failure);
      await adapter.stop();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  // ZW0204: the node never acknowledged the command.
  await withAdapter(
    {
      setValue() {
        const error = new Error("The node did not acknowledge the command (ZW0204)");
        error.name = "ZWaveError";
        error.code = ZWaveErrorCodes.Controller_CallbackNOK;
        return Promise.reject(error);
      },
    },
    (error) => {
      assert.equal(error.status, 502);
      assert.equal(error.code, "ZW0204");
      assert.match(error.message, /did not acknowledge/i);
      assert.match(error.hint, /powered and in range/i);
    }
  );

  // The driver accepted the call but reported a non-success result.
  await withAdapter(
    { value: 999, setValue: () => Promise.resolve({ status: SetValueStatus.InvalidValue }) },
    (error) => {
      assert.equal(error.status, 400);
      assert.match(error.message, /out of range/i);
    }
  );

  // Dead nodes fail fast instead of stalling the send queue.
  await withAdapter(
    { status: NodeStatus.Dead, setValue: () => Promise.resolve({ status: SetValueStatus.Success }) },
    (error) => {
      assert.equal(error.status, 502);
      assert.equal(error.code, "ZW_NODE_DEAD");
    }
  );

  // Unknown nodes are a 404, not a 500.
  await withAdapter(
    { deviceId: "zwave:99", setValue: () => Promise.resolve({ status: SetValueStatus.Success }) },
    (error) => assert.equal(error.status, 404)
  );
});

test("rules await actions and changed compares previous values", async () => {
  assert.equal(compare("changed", 2, undefined, 1), true);
  assert.equal(compare("changed", 2, undefined, 2), false);
  const actions = [];
  const rule = {
    id: "rule-1",
    name: "Motion light",
    enabled: true,
    trigger: { protocol: "zigbee", device: "zigbee:motion", path: "occupancy", operator: "==", value: true },
    actions: [{ protocol: "zigbee", device: "zigbee:light", payload: { state: "ON" } }],
  };
  await evaluateEvent(
    {
      type: "state",
      protocol: "zigbee",
      device: "zigbee:motion",
      state: { occupancy: true },
      previous: { occupancy: false },
    },
    {
      listRules: async () => [rule],
      executeAction: async (action) => actions.push(action),
    }
  );
  assert.equal(actions.length, 1);
});

test("MQTT adapter subscribes, emits state, and publishes messages", async () => {
  class FakeMqttClient extends EventEmitter {
    subscribe(topic, options, callback) {
      callback(null, [{ topic, qos: options.qos ?? 0 }]);
    }
    unsubscribe(topic, callback) {
      callback(null, [topic]);
    }
    publish(topic, payload, options, callback) {
      this.lastPublish = { topic, payload: String(payload), options };
      callback(null);
    }
    end(force, options, callback) {
      callback();
    }
  }

  const client = new FakeMqttClient();
  const adapter = new MqttAdapter(
    {
      enabled: true,
      url: "mqtt://127.0.0.1:1883",
      username: "",
      password: "",
      clientId: "cora-test",
      keepalive: 60,
      connectTimeout: 1000,
      reconnectPeriod: 2000,
      subscriptions: [{ topic: "test/inbound", qos: 0 }],
    },
    {
      connectFn: () => {
        queueMicrotask(() => client.emit("connect"));
        return client;
      },
    }
  );

  await adapter.start();
  assert.deepEqual(adapter.listSubscriptions(), [{ topic: "test/inbound", qos: 0 }]);

  client.emit("message", "test/inbound", Buffer.from('{"temperature":21}'), { qos: 1, retain: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(getDevice("mqtt:test/inbound").state.payload.temperature, 21);

  const publish = await adapter.sendCommand("test/outbound", { state: "ON" }, { qos: 1, retain: true });
  assert.equal(publish.accepted, true);
  assert.equal(client.lastPublish.topic, "test/outbound");
  assert.equal(client.lastPublish.payload, '{"state":"ON"}');

  await adapter.unsubscribe("test/inbound");
  assert.deepEqual(adapter.listSubscriptions(), []);
  await adapter.stop();
});

test("Matter and BLE adapters ingest state and accept commands", async () => {
  class MockCommissioningClient {}
  const nativeCalls = [];
  const endpoint = {
    commands: {
      onOff: {
        on: async () => {
          nativeCalls.push("on");
          return { ok: true };
        },
        off: async () => {
          nativeCalls.push("off");
          return { ok: true };
        },
      },
      levelControl: {
        moveToLevelWithOnOff: async (input) => {
          nativeCalls.push({ level: input.level, transitionTime: input.transitionTime });
          return { ok: true };
        },
      },
    },
    commandsOf: () => ({ setMode: async (input) => nativeCalls.push({ setMode: input }) }),
  };
  const mockNode = {
    id: "lamp-1",
    maybeStateOf: () => ({ deviceName: "Lab Lamp", peerAddress: { nodeId: 44 } }),
    endpoints: { for: () => endpoint },
    decommission: async () => {},
    delete: async () => {},
  };
  const peers = {
    [Symbol.iterator]: function* () {
      yield mockNode;
    },
    discover: async () => [mockNode],
    commission: async () => mockNode,
    get: (id) => (String(id).includes("lamp-1") ? mockNode : undefined),
  };
  const matter = new MatterAdapter(
    { enabled: true, bridge: "local", storageId: "test-controller" },
    {
      controller: {
        peers,
        start: async () => {},
        close: async () => {},
      },
      sdk: {
        Seconds: (seconds) => seconds,
        CommissioningClient: MockCommissioningClient,
      },
    }
  );
  const ble = new BleAdapter({ enabled: true, adapter: "default", scanMode: "passive" });

  await matter.start();
  await ble.start();

  await matter.ingestState("lamp-1", { on: false });
  await matter.ingestState("sensor-1", { temperature: 21.2 });
  await ble.ingestState("tag-1", { battery: 92 });
  assert.equal(getDevice("matter:lamp-1").state.on, false);
  assert.equal(getDevice("ble:tag-1").state.battery, 92);

  await matter.sendCommand("matter:lamp-1", { on: true });
  await matter.sendCommand("matter:lamp-1", { level: 120, transitionTime: 5 });
  await matter.sendCommand("matter:lamp-1", { behavior: "modeSelect", command: "setMode", input: { mode: 1 } });
  await ble.sendCommand("ble:tag-1", { led: true });
  assert.equal(getDevice("matter:lamp-1").state.on, true);
  assert.equal(getDevice("ble:tag-1").state.led, true);
  assert.equal(nativeCalls.length, 3);

  const discovered = await matter.discover({ timeoutSeconds: 2 });
  assert.equal(discovered.discovered.length, 1);
  const commissioned = await matter.commission({ pairingCode: "MT:TEST" });
  assert.equal(commissioned.commissioned.id, "lamp-1");

  const removedVirtual = await matter.decommission("matter:sensor-1", { force: true });
  assert.equal(removedVirtual.removed, true);
  assert.equal(removedVirtual.virtualOnly, true);
  assert.equal(getDevice("matter:sensor-1"), null);

  await matter.stop();
  await ble.stop();
});

test("MQTT rules can trigger MQTT publish actions", async () => {
  const actions = [];
  const mqttRule = {
    id: "rule-mqtt",
    name: "Mirror MQTT event",
    enabled: true,
    trigger: { protocol: "mqtt", device: "mqtt:source/topic", operator: "==", value: "ON" },
    actions: [{ protocol: "mqtt", topic: "target/topic", payload: { mirrored: true } }],
  };

  await evaluateEvent(
    {
      type: "state",
      protocol: "mqtt",
      device: "mqtt:source/topic",
      state: { topic: "source/topic", payload: "ON" },
      previous: { topic: "source/topic", payload: "OFF" },
      value: "ON",
      previousValue: "OFF",
    },
    {
      listRules: async () => [mqttRule],
      executeAction: async (action) => actions.push(action),
    }
  );

  assert.equal(actions.length, 1);
  assert.equal(actions[0].protocol, "mqtt");
  assert.equal(actions[0].topic, "target/topic");
});

test("device alias overrides discovered name and can be cleared", async () => {
  updateDeviceState("zigbee", "0x00124b", { occupancy: true });
  const id = "zigbee:0x00124b";
  assert.equal(getDevice(id).name, id);

  setDeviceAlias(id, "Hall Motion");
  assert.equal(getDevice(id).alias, "Hall Motion");
  assert.equal(getDevice(id).name, "Hall Motion");

  upsertDevice("zigbee", "0x00124b", { name: "Vendor Sensor" });
  assert.equal(getDevice(id).name, "Hall Motion");
  assert.equal(getDevice(id).discoveredName, "Vendor Sensor");

  setDeviceAlias(id, null);
  assert.equal(getDevice(id).alias, null);
  assert.equal(getDevice(id).name, "Vendor Sensor");
});

test("REST routes dispatch normalized direct commands", async () => {
  const calls = [];
  const aliasWrites = [];
  const zigbeeAdapter = {
    start: async () => {},
    stop: async () => {},
    sendCommand: async (...args) => { calls.push(args); return { accepted: true }; },
  };
  const zwaveAdapter = { start: async () => {}, stop: async () => {} };
  const mqttAdapter = {
    start: async () => {},
    stop: async () => {},
    sendCommand: async (...args) => {
      calls.push(["mqtt", ...args]);
      return { accepted: true };
    },
    subscribe: async () => ({ subscribed: true, granted: [] }),
    unsubscribe: async () => ({ unsubscribed: true, granted: [] }),
    listSubscriptions: () => [],
  };
  const matterAdapter = {
    start: async () => {},
    stop: async () => {},
    refreshNodes: async () => [{ id: "lamp-1" }],
    discover: async () => ({ discovered: [{ id: "lamp-1" }] }),
    commission: async () => ({ commissioned: { id: "lamp-1" } }),
    decommission: async () => ({ removed: true, id: "lamp-1" }),
    sendCommand: async (...args) => {
      calls.push(["matter", ...args]);
      return { accepted: true };
    },
    ingestState: async (...args) => {
      calls.push(["matter-state", ...args]);
      return { accepted: true };
    },
  };
  const bleAdapter = {
    start: async () => {},
    stop: async () => {},
    sendCommand: async (...args) => {
      calls.push(["ble", ...args]);
      return { accepted: true };
    },
    ingestState: async (...args) => {
      calls.push(["ble-state", ...args]);
      return { accepted: true };
    },
  };
  setPersistence({
    setDeviceAlias: async (deviceId, alias) => {
      aliasWrites.push({ deviceId, alias });
      return alias;
    },
    removeDeviceAlias: async (deviceId) => {
      aliasWrites.push({ deviceId, alias: null });
      return true;
    },
  });
  configureProtocols({}, { zigbeeAdapter, zwaveAdapter, mqttAdapter, matterAdapter, bleAdapter });
  updateDeviceState("zigbee", "0x123", { state: "OFF" });
  const app = createApp({ frontendDist: path.join(os.tmpdir(), "missing-cora-frontend") });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const response = await fetch(
      `http://127.0.0.1:${address.port}/api/devices/zigbee/${encodeURIComponent("zigbee:0x123")}/command`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload: { state: "ON" } }),
      }
    );
    assert.equal(response.status, 200);
    assert.equal(calls[0][0], "zigbee:0x123");
    assert.deepEqual(calls[0][1], { state: "ON" });

    const mqttResponse = await fetch(`http://127.0.0.1:${address.port}/api/mqtt/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "test/outbound", payload: { ok: true } }),
    });
    assert.equal(mqttResponse.status, 200);
    assert.equal(calls[1][0], "mqtt");
    assert.equal(calls[1][1], "test/outbound");
    assert.deepEqual(calls[1][2], { ok: true });

    const aliasResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/devices/${encodeURIComponent("zigbee:0x123")}/alias`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alias: "Desk Lamp" }),
      }
    );
    assert.equal(aliasResponse.status, 200);
    assert.equal(aliasWrites.length, 1);
    assert.deepEqual(aliasWrites[0], { deviceId: "zigbee:0x123", alias: "Desk Lamp" });
    assert.equal(getDevice("zigbee:0x123").name, "Desk Lamp");
    const display = body => fetch(`http://127.0.0.1:${address.port}/api/devices/zigbee%3A0x123/display`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal((await display({ alias: "Bad", homeIcon: "unknown" })).status, 400);
    assert.equal((await display({ alias: "Bad", homeCategory: "unknown" })).status, 400);
    assert.equal(aliasWrites.length, 1);
    const appearance = await display({ alias: "Desk Lamp", homeCategory: "lights", homeIcon: "switch" });
    assert.equal(appearance.status, 200);
    assert.equal((await appearance.json()).device.homeIcon, "switch");
    assert.equal(getDevice("zigbee:0x123").homeCategory, "lights");

    const categories = (body, key = "") => fetch(`http://127.0.0.1:${address.port}/api/home/categories${key ? "/" + key : ""}`, {
      method: !body ? "DELETE" : key ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal((await categories({ label: "Lights", icon: "remote" })).status, 409);
    assert.equal((await categories({ label: "Office", icon: "invalid" })).status, 400);
    const { category } = await (await categories({ label: " Office ", icon: "remote" })).json();
    assert.equal(category.label, "Office");
    const writesBeforeMove = aliasWrites.length;
    const commandsBeforeMove = calls.length;
    const order = (key, ids) => fetch(`http://127.0.0.1:${address.port}/api/home/categories/${key}/order`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }),
    });
    assert.equal((await order("missing", [])).status, 404);
    assert.equal((await order("lights", ["zigbee:0x123", "zigbee:0x123"])).status, 400);
    assert.equal((await order("lights", ["missing"])).status, 400);
    assert.equal((await order(category.key, ["zigbee:0x123"])).status, 400);
    const move = await display({ homeCategory: category.key });
    assert.equal(move.status, 200);
    const moved = (await move.json()).device;
    assert.equal(moved.homeCategory, category.key);
    assert.equal((await order(category.key, [moved.id])).status, 200);
    assert.equal((await order(category.key, [])).status, 200);
    assert.equal(moved.alias, "Desk Lamp");
    assert.equal(moved.homeIcon, "switch");
    assert.equal(aliasWrites.length, writesBeforeMove);
    assert.equal(calls.length, commandsBeforeMove);
    assert.equal((await display({ homeCategory: "missing" })).status, 400);
    assert.equal(getDevice("zigbee:0x123").homeCategory, category.key);
    const saveLayout = homeLayout => fetch(`http://127.0.0.1:${address.port}/api/home/layout`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ homeLayout }),
    });
    assert.equal((await saveLayout(["lights"])).status, 400);
    assert.equal((await saveLayout(["lights", "lights", null, null, null, null])).status, 400);
    assert.equal((await saveLayout(["unknown", null, null, null, null, null])).status, 400);
    const positions = [category.key, null, "lights", null, null, null];
    assert.deepEqual((await (await saveLayout(positions)).json()).homeLayout, positions);
    assert.equal((await saveLayout([])).status, 200);
    assert.equal((await categories({ label: "office", icon: "chip" })).status, 409);
    assert.equal((await display({ alias: "Desk Lamp", homeCategory: category.key })).status, 200);
    assert.equal((await categories({ label: "Study", icon: "door" }, category.key)).status, 200);
    assert.equal(getDevice("zigbee:0x123").homeCategory, category.key);
    assert.equal((await categories(undefined, category.key)).status, 409);
    await display({ alias: "Desk Lamp", homeCategory: "lights" });
    assert.equal((await categories(undefined, category.key)).status, 200);

    const matterCommand = await fetch(
      `http://127.0.0.1:${address.port}/api/devices/matter/${encodeURIComponent("matter:lamp-1")}/command`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload: { on: true } }),
      }
    );
    assert.equal(matterCommand.status, 200);

    const bleCommand = await fetch(
      `http://127.0.0.1:${address.port}/api/devices/ble/${encodeURIComponent("ble:tag-1")}/command`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload: { led: true } }),
      }
    );
    assert.equal(bleCommand.status, 200);

    const matterState = await fetch(
      `http://127.0.0.1:${address.port}/api/devices/matter/${encodeURIComponent("matter:lamp-1")}/state`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state: { on: false } }),
      }
    );
    assert.equal(matterState.status, 200);

    const bleState = await fetch(
      `http://127.0.0.1:${address.port}/api/devices/ble/${encodeURIComponent("ble:tag-1")}/state`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state: { battery: 85 } }),
      }
    );
    assert.equal(bleState.status, 200);

    const matterNodes = await fetch(`http://127.0.0.1:${address.port}/api/controllers/matter/nodes`);
    assert.equal(matterNodes.status, 200);

    const matterDiscover = await fetch(`http://127.0.0.1:${address.port}/api/controllers/matter/discover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timeoutSeconds: 5 }),
    });
    assert.equal(matterDiscover.status, 200);

    const matterCommission = await fetch(`http://127.0.0.1:${address.port}/api/controllers/matter/commission`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pairingCode: "MT:TEST" }),
    });
    assert.equal(matterCommission.status, 202);

    const matterRemove = await fetch(
      `http://127.0.0.1:${address.port}/api/controllers/matter/devices/${encodeURIComponent("matter:lamp-1")}?force=true`,
      { method: "DELETE" }
    );
    assert.equal(matterRemove.status, 200);

    updateDeviceState("matter", "virtual-temp", { temperature: 30 });
    const cleanupVirtual = await fetch(`http://127.0.0.1:${address.port}/api/controllers/matter/cleanup-virtual`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ olderThanSeconds: 0 }),
    });
    assert.equal(cleanupVirtual.status, 200);
    const cleanupPayload = await cleanupVirtual.json();
    assert.equal(cleanupPayload.count >= 1, true);
    assert.equal(cleanupPayload.removed.includes("matter:virtual-temp"), true);

    assert.equal(calls.some((entry) => entry[0] === "matter"), true);
    assert.equal(calls.some((entry) => entry[0] === "ble"), true);
    assert.equal(calls.some((entry) => entry[0] === "matter-state"), true);
    assert.equal(calls.some((entry) => entry[0] === "ble-state"), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    setPersistence(null);
  }
});

test("REST API rejects unauthorized tokens and cross-origin requests", async () => {
  const app = createApp({
    frontendDist: path.join(os.tmpdir(), "missing-cora-frontend"),
    apiToken: "test-secret",
    allowedOrigins: ["http://localhost:5173"],
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}/api/devices`;
    assert.equal((await fetch(base)).status, 401);
    assert.equal(
      (await fetch(base, { headers: { Origin: "https://evil.example", Authorization: "Bearer test-secret" } })).status,
      403
    );
    assert.equal((await fetch(base, { headers: { Authorization: "Bearer test-secret" } })).status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("concurrent rule creation is serialized without lost updates", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cora-rules-"));
  configureRulesPath(path.join(directory, "rules.json"));
  try {
    const rules = Array.from({ length: 12 }, (_, index) => ({
      name: `Rule ${index}`,
      enabled: true,
      trigger: {
        protocol: "zigbee",
        device: "zigbee:motion",
        path: "occupancy",
        operator: "==",
        value: true,
      },
      actions: [{ protocol: "zigbee", device: "zigbee:light", payload: { state: "ON" } }],
    }));
    const created = await Promise.all(rules.map(createRule));
    const stored = await listRules();
    assert.equal(stored.length, rules.length);
    assert.equal(new Set(created.map((rule) => rule.id)).size, rules.length);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("SQLite persistence migrates rules, stores snapshots, and records events", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cora-db-"));
  const rulesPath = path.join(directory, "rules.json");
  const dbPath = path.join(directory, "cora.db");

  const seedRules = [
    {
      id: "seed-rule",
      name: "Seed rule",
      enabled: true,
      trigger: {
        protocol: "zigbee",
        device: "zigbee:motion",
        path: "occupancy",
        operator: "==",
        value: true,
      },
      actions: [{ protocol: "zigbee", device: "zigbee:light", payload: { state: "ON" } }],
    },
  ];

  await writeFile(rulesPath, `${JSON.stringify(seedRules, null, 2)}\n`, "utf8");

  const persistence = createSqlitePersistence({
    enabled: true,
    path: dbPath,
    eventsEnabled: true,
    maxEvents: 1000,
    migrateRulesFromJson: true,
  });

  try {
    configureRulesPath(rulesPath);
    configureRulesRepository(persistence.rules);
    configureDevicePersistence({
      saveSnapshot: (snapshot) => persistence.saveSnapshot(snapshot),
      appendEvent: (event) => persistence.appendEvent(event),
    });

    const migration = await persistence.migrateRulesFromJson(rulesPath, readRulesFileForMigration);
    assert.equal(migration.imported, 1);

    const migratedRules = await listRules();
    assert.equal(migratedRules.length, 1);
    assert.equal(migratedRules[0].id, "seed-rule");

    setControllerState("mqtt", { status: "ready", url: "mqtt://127.0.0.1:1883" });
    updateDeviceState("zigbee", "0x00124b", { occupancy: true });

    const storedSnapshot = persistence.loadSnapshot();
    assert.equal(storedSnapshot.controllers.mqtt.status, "ready");
    assert.equal(storedSnapshot.devices.some((device) => device.id === "zigbee:0x00124b"), true);

    const events = persistence.listEvents({ limit: 20, protocol: "zigbee" });
    assert.equal(events.some((event) => event.type === "state" && event.device === "zigbee:0x00124b"), true);

    await persistence.setDeviceAlias("zigbee:0x00124b", "Kitchen Sensor");
    assert.equal(await persistence.getDeviceAlias("zigbee:0x00124b"), "Kitchen Sensor");
    assert.deepEqual(await persistence.listDeviceAliases(), [{ deviceId: "zigbee:0x00124b", alias: "Kitchen Sensor" }]);
    assert.equal(await persistence.removeDeviceAlias("zigbee:0x00124b"), true);
    assert.equal(await persistence.getDeviceAlias("zigbee:0x00124b"), null);
  } finally {
    configureRulesRepository(null);
    configureDevicePersistence({});
    persistence.close();
    await rm(directory, { recursive: true, force: true });
  }
});

