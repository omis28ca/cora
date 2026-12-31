import assert from "node:assert/strict";
import test from "node:test";
import { configureDevicePersistence, getSnapshot, hydrateSnapshot, onDeviceEvent,
  resetDeviceStore, setControllerState, upsertDevice, setDeviceAlias, updateMqttState } from "../src/devices/store.js";
import { describeDevice } from "../../frontend/src/utils/deviceModel.js";
import { createPush } from "../src/push.js";
import { createSqlitePersistence } from "../src/persistence/sqlite.js";
import { scheduleRecovery } from "../src/protocols/recovery.js";
import { availabilityMessage, recoveryMessage } from "../../frontend/src/utils/radioEvents.js";

test("saved names survive reports and match Home, availability alerts and push", async t => {
  t.after(resetDeviceStore);
  const events = [];
  const sent = [];
  const push = createPush({ load: () => ({ keys: {}, subscriptions: [{}] }), save() {} },
    async (_, payload) => sent.push(JSON.parse(payload).body));
  onDeviceEvent(event => { if (event.type === "availability") events.push(event); });
  for (const protocol of ["zigbee", "zwave"]) {
    const name = "Patio-1.A_B";
    const device = upsertDevice(protocol, "4", { name: "Factory name", availability: "offline" });
    setDeviceAlias(device.id, name);
    hydrateSnapshot(getSnapshot());
    const updated = upsertDevice(protocol, "4", { name: "Factory name", availability: "online" });
    assert.equal(describeDevice(updated).name, name);
    assert.ok(availabilityMessage(events.at(-1)).includes(name));
    await push.notify(events.at(-1));
    assert.equal(sent.at(-1), name);
  }
  assert.equal(events.length, 2);
  const topic = updateMqttState("home/lamp", "on");
  setDeviceAlias(topic.id, "Patio");
  updateMqttState("home/lamp", "off");
  assert.equal(setDeviceAlias(topic.id, null).name, "MQTT home/lamp");
});

test("only confirmed radio transitions notify, even across snapshots and sleeping states", t => {
  t.after(resetDeviceStore);
  const events = [];
  onDeviceEvent(event => { if (event.type === "availability") events.push(event); });
  const save = (protocol, id, availability) => upsertDevice(protocol, id, { name: "Patio", availability });
  setControllerState("zwave", { ownNodeId: 1 });
  for (const status of ["online", "asleep", "online", "unknown", "dead", "dead"]) {
    save("zwave", "4", status);
    save("zwave", "1", status);
    save("mqtt", "4", status);
  }
  hydrateSnapshot(getSnapshot());
  for (const status of ["unknown", "dead", "unknown", "online", "online"]) save("zwave", "4", status);
  for (const status of ["online", "unknown", "offline", "offline", "online", "stale", "online"]) {
    save("zigbee", "0x01", status);
  }
  assert.deepEqual(events.map(availabilityMessage), [
    "Z-Wave · Patio went offline", "Z-Wave · Patio is back online",
    "Zigbee · Patio went offline", "Zigbee · Patio is back online",
    "Zigbee · Patio has not checked in", "Zigbee · Patio checked in again",
  ]);
});

test("manual and automatic checks are stored once per result and filtered before limiting", async t => {
  const db = createSqlitePersistence({ enabled: true, path: ":memory:", eventsEnabled: true, maxEvents: 100 });
  t.after(() => { resetDeviceStore(); db.close(); });
  configureDevicePersistence({ appendEvent: db.appendEvent });
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100000 });
  const device = upsertDevice("zigbee", "0x1", { name: "Porch", availability: "online" });
  const recovery = scheduleRecovery("zigbee", {
    enabled: true, busy: () => false, devices: () => [device], describe: item => item,
    select: () => device, ping: async () => false,
  });
  t.after(recovery.stop);
  await recovery.retryNow(device.id);
  t.mock.timers.tick(15000);
  await new Promise(resolve => setImmediate(resolve));
  upsertDevice("zigbee", "0x1", { availability: "offline" });
  upsertDevice("zigbee", "0x1", { availability: "offline" });
  const rows = db.listEvents({ recoveryOnly: true, device: device.id, protocol: "zigbee", limit: 3 });
  assert.deepEqual(rows.map(row => row.type), ["availability", "recovery", "recovery"]);
  assert.equal(rows[1].source, "automatic");
  assert.equal(rows[2].source, "manual");
  assert.equal(recoveryMessage(rows[1]), "Automatic ping · No response · 0.0 s");
  assert.equal(db.listEvents({ device: device.id, protocol: "zwave" }).length, 0);
});
