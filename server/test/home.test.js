import assert from "node:assert/strict";
import test from "node:test";
import { degrees, poolZones, radioAlerts, ringLayout, ringSlots, swapSlots } from "../../frontend/src/utils/home.js";
import { describeAll, describeDevice, groupByCategory, moveDeviceTo, setSetpoint } from "../../frontend/src/utils/deviceModel.js";
import { getSnapshot, hydrateSnapshot, resetDeviceStore, setDeviceAlias, setDeviceOrder, setHomeCategories, setHomeLayout, upsertDevice } from "../src/devices/store.js";

test("device order is independent per category, survives renames and reloads, and resets", t => {
  t.after(resetDeviceStore);
  setHomeCategories([{ key: "custom-room", label: "Room", icon: "door" }]);
  const add = (name, homeCategory) => upsertDevice("zigbee", name, { name, homeCategory });
  for (const name of ["A", "B", "C"]) add(name, "lights");
  for (const name of ["D", "E"]) add(name, "custom-room");
  const group = key => {
    const { devices, homeCategories, deviceOrders } = getSnapshot();
    return groupByCategory(describeAll(devices, homeCategories), homeCategories, deviceOrders)
      .find(item => item.key === key).devices;
  };
  const moved = moveDeviceTo(group("lights"), "zigbee:A", "zigbee:C");
  assert.deepEqual(moved, ["zigbee:B", "zigbee:C", "zigbee:A"]);
  assert.equal(moveDeviceTo(group("lights"), "zigbee:B", "zigbee:B"), null);
  setDeviceOrder("lights", moved);
  setDeviceOrder("custom-room", moveDeviceTo(group("custom-room"), "zigbee:E", "zigbee:D"));
  const snapshot = JSON.parse(JSON.stringify(getSnapshot()));
  resetDeviceStore();
  hydrateSnapshot(snapshot);
  setDeviceAlias("zigbee:B", "Zulu");
  add("AA", "lights");
  assert.deepEqual(group("lights").map(d => d.name), ["Zulu", "C", "A", "AA"]);
  setDeviceOrder("lights", []);
  assert.deepEqual(group("lights").map(d => d.name), ["A", "AA", "C", "Zulu"]);
  assert.deepEqual(group("custom-room").map(d => d.name), ["E", "D"]);
  setHomeCategories([]);
  assert.deepEqual(getSnapshot().deviceOrders, {});
});

test("swapped and empty Home positions persist for built-in and custom categories", t => {
  t.after(resetDeviceStore);
  const groups = [{ key: "lights" }, { key: "custom-room" }];
  setHomeCategories([groups[1]]);
  const swapped = swapSlots(ringSlots(groups), 0, 1);
  assert.deepEqual(swapped, ["lights", "custom-room", null, null, null, null]);
  const moved = swapSlots(ringSlots(groups, null, swapped), 1, 4, swapped);
  setHomeLayout(moved);
  const snapshot = JSON.parse(JSON.stringify(getSnapshot()));
  resetDeviceStore();
  hydrateSnapshot(snapshot);
  const saved = getSnapshot().homeLayout;
  assert.deepEqual(saved, ["lights", null, null, null, "custom-room", null]);
  assert.equal(ringSlots([...groups, { key: "pool" }], null, saved)[4].group.key, "custom-room");
  setHomeCategories([]);
  assert.deepEqual(getSnapshot().homeLayout, ["lights", null, null, null, null, null]);
  hydrateSnapshot({});
  assert.deepEqual(getSnapshot().homeLayout, []);
});

test("custom categories survive snapshots and preserve individual icon choices", t => {
  t.after(resetDeviceStore);
  const room = { key: "custom-test", label: "Office", icon: "door" };
  setHomeCategories([room]);
  upsertDevice("zigbee", "one", { name: "A", homeCategory: room.key });
  upsertDevice("zigbee", "two", { name: "B", homeCategory: room.key, homeIcon: "remote" });
  const snapshot = JSON.parse(JSON.stringify(getSnapshot()));
  resetDeviceStore();
  hydrateSnapshot(snapshot);
  const { devices, homeCategories } = getSnapshot();
  const [group] = groupByCategory(describeAll(devices, homeCategories), homeCategories);
  assert.equal(group.label, "Office");
  assert.equal(group.icon, "door");
  assert.deepEqual(group.devices.map(item => item.icon), ["door", "remote"]);
  hydrateSnapshot({ devices });
  assert.deepEqual(getSnapshot().homeCategories, []);
  assert.ok(describeAll(devices).every(item => item.category !== room.key));
});

test("explicit Home choices survive renames, snapshots and reports and can reset independently", t => {
  t.after(resetDeviceStore);
  const raw = upsertDevice("zigbee", "demo", { name: "Desk light", state: { state: "ON" } });
  const original = describeDevice(raw);
  assert.equal(original.category, "lights");
  setDeviceAlias(raw.id, null, { homeCategory: "sensors", homeIcon: "remote" });
  hydrateSnapshot(getSnapshot());
  upsertDevice("zigbee", "demo", { name: "Updated light", state: { state: "OFF" } });
  const edited = describeDevice(setDeviceAlias(raw.id, "Patio lamp"));
  assert.equal(edited.icon, "remote");
  assert.equal(edited.category, "sensors");
  assert.equal(edited.power.on, false);
  const automaticIcon = describeDevice(setDeviceAlias(raw.id, "Patio lamp", { homeIcon: null }));
  assert.equal(automaticIcon.icon, "sensor");
  const reset = describeDevice(setDeviceAlias(raw.id, "Patio lamp", { homeCategory: null }));
  assert.equal(reset.icon, original.icon);
  assert.equal(reset.category, original.category);
});

test("Home alerts distinguish unreachable radios, overdue check-ins and normal sleep", () => {
  const controllers = { zigbee: { status: "ready" }, zwave: { status: "ready", ownNodeId: 1 } };
  const models = describeAll([
    { id: "zwave:1", radioId: "1", protocol: "zwave", status: "Dead" },
    { id: "zwave:4", radioId: "4", protocol: "zwave", status: "Dead" },
    { id: "zigbee:remote", protocol: "zigbee", availability: "stale" },
    { id: "zigbee:lamp", protocol: "zigbee", availability: "online" },
    { id: "zwave:2", radioId: "2", protocol: "zwave", status: "Asleep" },
    { id: "mqtt:test", protocol: "mqtt" },
  ]);
  const recovery = { "zwave:2": { mode: "passive" }, "zigbee:lamp": { mode: "retry" } };
  assert.deepEqual(radioAlerts(models, recovery, controllers, true), {
    "zwave:4": "Offline", "zigbee:remote": "Awaiting check-in", "zigbee:lamp": "Retry scheduled",
  });
  controllers.zwave.status = "error";
  assert.equal(radioAlerts(models, recovery, controllers, true)["zwave:4"], "Radio offline");
  assert.equal(radioAlerts(models, null, controllers, false)["zigbee:lamp"], "Radio offline");
});

test("the six reference slots are stable and an extra category can be selected", () => {
  const groups = ["pool", "lights", "climate", "outlets", "fan", "tv", "solar", "locks"].map(key => ({ key }));
  const slots = ringLayout(groups, groups[0]);
  assert.deepEqual(slots.map(item => item.group.key), ["pool", "lights", "solar", "outlets", "fan", "tv"]);
  assert.ok(ringLayout(groups, groups[7]).some(item => item.group.key === "locks"));
  assert.equal(ringLayout([groups[2]], groups[2]).length, 1);
});

test("spa controller, water sensor and switches are separate from the pool", () => {
  const spa = { name: "Spa Heater", setpoint: { value: 39, unit: "°C" } };
  const sensor = { name: "Spa sensor", temperature: { value: 37, unit: "°C" } };
  const jets = { name: "Jets", power: { on: true } };
  const light = { name: "Spa Light", power: { on: false } };
  const [pool, zone] = poolZones([{ name: "Pool", temperature: { value: 25 } }, spa, sensor, jets, light]);
  assert.deepEqual(pool.actions, []);
  assert.equal(zone.primary, spa);
  assert.equal(zone.temperature, sensor.temperature);
  assert.deepEqual(zone.actions, [jets, light]);
  assert.equal(Math.round(degrees(zone.temperature, "°F")), 99);
  assert.equal(Math.round(degrees(spa.setpoint, "°F")), 102);
  assert.equal(degrees({ value: 68, unit: "°F" }, "°C"), 20);
});

test("Zigbee setpoint uses exposed range and sends native increments", () => {
  const device = describeDevice({
    protocol: "zigbee", id: "spa", name: "Spa",
    state: { occupied_heating_setpoint: 39 },
    exposes: [{ features: [{ property: "occupied_heating_setpoint", value_min: 10, value_max: 40, value_step: .1 }] }],
  });
  assert.deepEqual(device.setpoint, { value: 39, min: 10, max: 40, step: .1, unit: "°C" });
  const store = { sendZigbeeCommand: (id, data) => [id, data] };
  assert.deepEqual(setSetpoint(store, device, 39.1), ["spa", { occupied_heating_setpoint: 39.1 }]);
});
