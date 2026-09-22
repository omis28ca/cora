import assert from "node:assert/strict";
import test from "node:test";
import {
  categorizeDevice,
  describeAll,
  describeDevice,
  groupByCategory,
  setLevel,
  setPower,
  setSetpoint,
} from "../../frontend/src/utils/deviceModel.js";

function zigbeeLight(overrides = {}) {
  return {
    id: "zigbee:0x001",
    protocol: "zigbee",
    name: "Kitchen Lamp",
    state: { state: "ON", brightness: 127, linkquality: 60 },
    ...overrides,
  };
}

function zwaveDimmer() {
  return {
    id: "zwave:12",
    protocol: "zwave",
    name: "Hallway Dimmer",
    values: {
      "38-0-currentValue": {
        valueId: { commandClass: 38, endpoint: 0, property: "currentValue" },
        commandClassName: "Multilevel Switch",
        propertyName: "currentValue",
        metadata: { label: "Current value", type: "number", writeable: false },
        value: 99,
      },
      "38-0-targetValue": {
        valueId: { commandClass: 38, endpoint: 0, property: "targetValue" },
        commandClassName: "Multilevel Switch",
        propertyName: "targetValue",
        metadata: { label: "Target value", type: "number", writeable: true },
        value: 99,
      },
    },
  };
}

function zwaveThermostat() {
  return {
    id: "zwave:15",
    protocol: "zwave",
    name: "Spa Heater",
    values: {
      "67-0-setpoint-1": {
        valueId: { commandClass: 67, endpoint: 0, property: "setpoint", propertyKey: 1 },
        commandClassName: "Thermostat Setpoint",
        propertyName: "setpoint",
        propertyKeyName: "Heating",
        metadata: { label: "Setpoint (Heating)", type: "number", unit: "\u00b0F", writeable: true, min: 40, max: 110 },
        value: 102,
      },
      "49-0-Air temperature": {
        valueId: { commandClass: 49, endpoint: 0, property: "Air temperature" },
        commandClassName: "Multilevel Sensor",
        propertyName: "Air temperature",
        propertyKeyName: "Air temperature",
        metadata: { label: "Air temperature", type: "number", unit: "\u00b0F", writeable: false },
        value: 99,
      },
    },
  };
}

test("describeDevice normalises a Zigbee light", () => {
  const model = describeDevice(zigbeeLight());
  assert.equal(model.category, "lights");
  assert.equal(model.power.on, true);
  assert.equal(model.level.value, 50);
  assert.equal(model.setpoint, null);
});

test("describeDevice normalises a Z-Wave dimmer and thermostat", () => {
  const dimmer = describeDevice(zwaveDimmer());
  assert.equal(dimmer.power.on, true);
  assert.equal(dimmer.level.value, 100);

  const thermostat = describeDevice(zwaveThermostat());
  assert.equal(thermostat.category, "pool");
  assert.equal(thermostat.setpoint.value, 102);
  assert.equal(thermostat.setpoint.unit, "\u00b0F");
  assert.equal(thermostat.temperature.value, 99);
});

test("categorizeDevice falls back to traits when the name is opaque", () => {
  const model = describeDevice({ id: "zigbee:0x9", protocol: "zigbee", name: "0x00158d0001", state: { state: "OFF" } });
  assert.equal(model.category, "outlets");
  assert.equal(categorizeDevice({ name: "Patio Ceiling Fan" }, {}), "fan");
  assert.equal(categorizeDevice({ name: "Living Room TV" }, {}), "tv");
  assert.equal(categorizeDevice({ name: "Roof Solar Inverter" }, {}), "solar");
});

test("groupByCategory keeps the configured ordering", () => {
  const models = describeAll({
    a: zigbeeLight(),
    b: zwaveThermostat(),
    c: zwaveDimmer(),
  });
  const groups = groupByCategory(models);
  assert.deepEqual(groups.map((group) => group.key), ["pool", "lights"]);
  assert.equal(groups[1].devices.length, 2);
});

test("commands translate to the right protocol calls", async () => {
  const calls = [];
  const store = {
    sendZigbeeCommand: (...args) => calls.push(["zigbee", ...args]),
    sendZwaveCommand: (...args) => calls.push(["zwave", ...args]),
  };

  setPower(store, describeDevice(zigbeeLight()), false);
  setLevel(store, describeDevice(zigbeeLight()), 100);
  setLevel(store, describeDevice(zwaveDimmer()), 50);
  setSetpoint(store, describeDevice(zwaveThermostat()), 103);

  assert.deepEqual(calls[0], ["zigbee", "zigbee:0x001", { state: "OFF" }]);
  assert.deepEqual(calls[1], ["zigbee", "zigbee:0x001", { brightness: 254 }]);
  assert.equal(calls[2][0], "zwave");
  assert.equal(calls[2][3], 50); // 50% of 99 rounded
  assert.equal(calls[3][3], 103);
});

test("unsupported commands raise a helpful error", () => {
  const model = describeDevice({ id: "ble:aa", protocol: "ble", name: "Beacon", state: {} });
  assert.throws(() => setSetpoint({}, model, 20), /not supported/i);
});


