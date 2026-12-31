import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { locateRadio } from "../src/protocols/usb.js";
import { ZigbeeAdapter } from "../src/protocols/zigbee.js";
import { ZWaveAdapter } from "../src/protocols/zwave.js";
import { getSnapshot } from "../src/devices/store.js";

const usb = { path: "COM4", vendorId: "10c4", productId: "ea60", serialNumber: "abc" };
async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "cora-usb-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return {
    enabled: true, usbBinding: path.join(dir, "usb.json"), port: "COM4",
    databasePath: path.join(dir, "devices.db"), coordinatorBackupPath: path.join(dir, "backup"),
    cacheDir: dir, networkKey: [], extendedPanId: [],
  };
}

test("enrollment requires confirmation, missing and ambiguous matches cannot take over a COM port", async t => {
  const config = await fixture(t);
  const radio = await locateRadio(config, () => [usb]);
  const moved = { ...usb, path: "COM12", vendorId: "10C4" };
  await assert.rejects(locateRadio(config, () => [moved]), /initial/);
  await radio.remember();
  for (const change of [{ serialNumber: "other" }, { vendorId: "ffff" }, { productId: "1234" }]) {
    await assert.rejects(locateRadio(config, () => [{ ...usb, ...change }]), /Waiting/);
  }
  await assert.rejects(locateRadio(config, () => [usb, moved]), /Multiple/);
  await writeFile(config.usbBinding, "{}");
  await assert.rejects(locateRadio(config, () => [usb]), /Invalid/);
});

test("Ubuntu follows numbered USB devices and leaves persistent udev paths alone", async t => {
  for (const port of ["/dev/ttyUSB0", "/dev/ttyACM1"]) {
    const config = { ...await fixture(t), port };
    const radio = await locateRadio(config, () => [{ ...usb, path: port }]);
    await radio.remember();
    const moved = { ...usb, path: "/dev/ttyUSB7" };
    const reused = { ...usb, path: port, serialNumber: "another" };
    assert.equal((await locateRadio(config, () => [reused, moved])).path, moved.path);
    await assert.rejects(locateRadio(config, () => [reused]), /Waiting/);
    const stable = "/dev/serial/by-id/usb-example";
    assert.equal((await locateRadio({ ...config, port: stable }, () => assert.fail())).path, stable);
  }
});

test("untracked, mapped, and serial-less ports retain explicit configuration", async t => {
  const config = await fixture(t);
  const never = () => assert.fail("Unexpected enumeration");
  assert.equal((await locateRadio({ port: "COM5" }, never)).path, "COM5");
  assert.equal((await locateRadio({ ...config, port: "/dev/zigbee" }, never)).path, "/dev/zigbee");
  const result = await locateRadio(config, () => [{ path: "COM4" }]);
  assert.deepEqual(result, { path: "COM4" });
});

for (const protocol of ["zigbee", "zwave"]) {
  test(protocol + " remembers a successful handshake and follows the dongle on retry", async t => {
    const config = await fixture(t);
    let ports = [usb];
    const opened = [];
    const deps = {
      listPorts: () => ports,
      converters: {},
      controllerFactory(options) {
        opened.push(options.serialPort.path);
        return Object.assign(new EventEmitter(), {
          start() {}, stop() {}, getDevicesIterator: () => [],
          getNetworkParameters() {}, getCoordinatorVersion() {}, getPermitJoin() {},
        });
      },
      DriverClass: class extends EventEmitter {
        constructor(port) {
          super();
          opened.push(port);
          this.controller = Object.assign(new EventEmitter(), { nodes: new Map() });
        }
        async start() { this.emit("driver ready"); }
        async destroy() {}
      },
    };
    const Adapter = protocol === "zigbee" ? ZigbeeAdapter : ZWaveAdapter;
    const adapter = new Adapter(config, deps);
    t.after(() => adapter.stop());
    await adapter.start();
    await adapter.stop();
    ports = [{ ...usb, serialNumber: "unrelated" }];
    adapter.restartDelay = 10;
    await assert.rejects(adapter.start(), /Waiting/);
    ports.push({ ...usb, path: "COM15" });
    for (let i = 0; i < 100 && getSnapshot().controllers[protocol].status !== "ready"; i++) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(getSnapshot().controllers[protocol].status, "ready");
    assert.equal(getSnapshot().controllers[protocol].port, "COM15");
    assert.deepEqual(opened, ["COM4", "COM15"]);
  });
}
