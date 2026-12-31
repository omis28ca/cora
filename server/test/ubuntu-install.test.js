import test from "node:test";
import assert from "node:assert/strict";
import { parseEnv } from "node:util";
import { selectRadio, updateEnv } from "../../deploy/ubuntu/radios.mjs";
import { selectLan } from "../../deploy/ubuntu/lan.mjs";

test("HTTPS selects only the home subnet and requires a choice for multiple interfaces", () => {
  const eth0 = [{ address: "192.168.1.40", cidr: "192.168.1.40/24" }];
  const wifi = [{ address: "172.19.39.11", cidr: "172.19.39.11/20" }];
  assert.deepEqual(selectLan("", { eth0, docker0: wifi }), { address: "192.168.1.40", subnet: "192.168.1.0/24" });
  assert.throws(() => selectLan("", { eth0, wifi }), /--lan-ip/);
  assert.equal(selectLan("172.19.39.11", { eth0, wifi }).subnet, "172.19.32.0/20");
  assert.throws(() => selectLan("192.168.1.41", { eth0 }), /--lan-ip/);
  for (const cidr of ["127.0.0.1/8", "192.168.1.40/8", "203.0.113.1/24", "10.0.0.1/32", "::1/128"]) {
    assert.throws(() => selectLan("", { eth0: [{ address: cidr.split("/")[0], cidr }] }), /--lan-ip/);
  }
});

const z = { path: "/dev/ttyUSB1", link: "/dev/serial/by-id/usb-z", bridge: "10C4:EA60", id: "10C4:EA60:ABC" };
const w = { path: "/dev/ttyACM0", link: "/dev/serial/by-id/usb-w", bridge: "1A86:55D4", id: "1A86:55D4:DEF" };
const other = { ...z, path: "/dev/ttyUSB0", link: undefined, id: "10C4:EA60:OTHER" };

test("Ubuntu installer maps both bridges regardless of enumeration order or old COM numbers", () => {
  assert.equal(selectRadio("zigbee", [w,z], { configured: "COM4" }), z);
  assert.equal(selectRadio("zwave", [z,w]), w);
  assert.equal(selectRadio("zigbee", [other,z], { saved: z.id, configured: other.path }), z);
  assert.equal(selectRadio("zigbee", [other,z], { configured: z.link }), z);
  assert.equal(selectRadio("zigbee", [other,z], { override: other.path }), other);
});

test("installer rejects absent, ambiguous and conflicting USB identities", () => {
  assert.throws(() => selectRadio("zigbee", [other,z]), /2 matches/);
  assert.throws(() => selectRadio("zwave", [z]), /0 matches/);
  assert.throws(() => selectRadio("zigbee", [other], { saved: z.id }), /0 matches/);
  assert.throws(() => selectRadio("zigbee", [other], { saved: z.id, override: other.path }), /conflicts/);
});

test("repeated installer updates preserve settings and comments", () => {
  const initial = "# paired network\r\nAPI_TOKEN='keep#me'\r\nexport ZIGBEE_ADAPTER_PATH = COM4\r\n";
  const changes = { ZIGBEE_ADAPTER_PATH: JSON.stringify(z.link), ZWAVE_ADAPTER_PATH: JSON.stringify(w.link) };
  const result = updateEnv(initial, changes);
  assert.equal(updateEnv(result, changes), result);
  assert.ok(result.startsWith("# paired network"));
  const env = parseEnv(result);
  assert.equal(env.API_TOKEN, "keep#me");
  assert.equal(env.ZIGBEE_ADAPTER_PATH, z.link);
  assert.equal(env.ZWAVE_ADAPTER_PATH, w.link);
});
