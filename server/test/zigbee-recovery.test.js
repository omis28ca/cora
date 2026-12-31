import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
import { getDevice, removeDevice, upsertDevice } from "../src/devices/store.js";
import { initialAvailability, startZigbeeRecovery } from "../src/protocols/zigbee-recovery.js";

function setup(t, overrides = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100_000_000 });
  const calls = [];
  const device = {
    ieeeAddr: "0x123", type: "Router", lastSeen: 1, interviewState: "SUCCESSFUL",
    async ping(disableRecovery) {
      calls.push([Date.now() - 100_000_000, disableRecovery]);
      throw new Error("No response");
    },
    ...overrides,
  };
  const controller = Object.assign(new EventEmitter(), {
    getDevicesIterator: () => [device],
    getDeviceByIeeeAddr: id => id === device.ieeeAddr ? device : undefined,
  });
  const current = () => getDevice("zigbee:0x123");
  upsertDevice("zigbee", device.ieeeAddr, { availability: initialAvailability(device), lastSeen: device.lastSeen });
  const recovery = startZigbeeRecovery(controller, () => controller.busy, () => calls.push("interview"));
  const stop = recovery.stop;
  t.after(() => {
    stop();
    removeDevice("zigbee", device.ieeeAddr);
  });
  function contact(reason = "messageEmitted") {
    device.lastSeen = Date.now();
    controller.emit("lastSeenChanged", { device, reason });
  }
  async function tick(count = 1) {
    for (let i = 0; i < count; i++) {
      t.mock.timers.tick(15_000);
      await setImmediate();
    }
  }
  return { device, controller, calls, contact, tick, recovery, stop, current };
}

test("quiet routers require two missed reads, back off, then recover without a write", async t => {
  const { device, calls, current, tick } = setup(t);
  assert.equal(current().availability, "unknown");
  await tick();
  assert.notEqual(current().availability, "offline");
  await tick(2);
  assert.equal(current().availability, "offline");
  assert.equal(initialAvailability(device), "offline");
  await tick(47);
  assert.deepEqual(calls.map(([ms]) => ms / 1000), [15, 45, 105, 225, 465]);
  assert.ok(calls.every(([, disabled]) => disabled === false));
  device.ping = async () => calls.push("ack");
  device.endpoints = [{
    supportsInputCluster: cluster => cluster === "genOnOff",
    read: async (cluster, attributes) => calls.push([cluster, attributes]),
  }];
  await tick();
  assert.equal(current().availability, "online");
  assert.equal(current().lastSeen, Date.now());
  await tick(20);
  assert.deepEqual(calls.slice(5), ["ack", ["genOnOff", ["onOff"]]]);
});

test("battery end devices wait for check-in and retry failed interviews at most once per five minutes", async t => {
  const { contact, calls, current, tick } = setup(t, {
    type: "EndDevice", powerSource: "Battery", interviewState: "FAILED",
  });
  assert.equal(current().availability, "stale");
  await tick(50);
  assert.deepEqual(calls, []);
  contact("deviceJoined");
  assert.equal(current().availability, "online");
  assert.deepEqual(calls, []);
  contact();
  contact();
  assert.deepEqual(calls, ["interview"]);
  await tick(20);
  contact("deviceAnnounce");
  assert.deepEqual(calls, ["interview", "interview"]);
});

test("pairing and interviews pause probes, and a fresh report supersedes an in-flight failure", async t => {
  const { device, controller, calls, current, tick, contact } = setup(t);
  controller.busy = true;
  await tick();
  controller.busy = false;
  device.interviewState = "IN_PROGRESS";
  await tick();
  assert.equal(calls.length, 0);
  device.interviewState = "SUCCESSFUL";
  await tick();
  const pending = Promise.withResolvers();
  device.ping = () => pending.promise;
  await tick(2);
  contact();
  pending.reject(new Error("timeout"));
  await setImmediate();
  assert.equal(current().availability, "online");
  await tick(10);
  assert.equal(calls.length, 1);
});

test("a manual end-device check does not schedule periodic pings", async t => {
  const { device, calls, recovery, tick } = setup(t, { type: "EndDevice" });
  const status = () => recovery.status()["zigbee:0x123"];
  assert.equal(status().mode, "passive");
  assert.equal(status().nextRetry, null);
  assert.deepEqual(await recovery.retryNow("zigbee:0x123"), { answered: false });
  await tick(8);
  assert.equal(calls.length, 1);
  device.ping = async () => {};
  assert.deepEqual(await recovery.retryNow("zigbee:0x123"), { answered: true });
  assert.equal(status().lastSeen, Date.now());
  assert.equal(status().nextRetry, null);
});

test("shutdown removes listeners and discards a late reply", async t => {
  const pending = Promise.withResolvers();
  const { controller, tick, stop, current } = setup(t, { ping: () => pending.promise });
  await tick();
  stop();
  assert.equal(controller.listenerCount("lastSeenChanged"), 0);
  pending.resolve();
  await setImmediate();
  assert.equal(current().availability, "unknown");
});
