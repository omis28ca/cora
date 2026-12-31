import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

// USB bridges observed on this installation. A saved serial takes precedence.
const bridges = { zigbee: "10C4:EA60", zwave: "1A86:55D4" };

function inventory() {
  return readdirSync("/dev").filter(name => /^tty(USB|ACM)\d+$/.test(name)).map(name => {
    const path = "/dev/" + name;
    const props = parseEnv(execFileSync("udevadm", ["info", "-q", "property", "-n", path], { encoding: "utf8" }));
    const bridge = (props.ID_VENDOR_ID + ":" + props.ID_MODEL_ID).toUpperCase();
    const serial = props.ID_SERIAL_SHORT?.toUpperCase();
    const link = props.DEVLINKS?.split(" ").find(p => p.startsWith("/dev/serial/by-id/") &&
      existsSync(p) && realpathSync(p) === path);
    return { path, link, bridge, id: serial && bridge + ":" + serial };
  });
}

export function selectRadio(protocol, ports, { override, configured, saved } = {}) {
  const stable = configured?.startsWith("/dev/") && !/^\/dev\/tty(USB|ACM)\d+$/.test(configured);
  const explicit = override || (stable && configured);
  let matches;
  if (explicit) {
    matches = ports.filter(p => p.path === explicit || p.link === explicit ||
      (existsSync(explicit) && realpathSync(explicit) === p.path));
  } else if (saved) {
    matches = ports.filter(p => p.id === saved);
  } else {
    matches = ports.filter(p => p.bridge === bridges[protocol]);
  }
  if (matches.length !== 1) {
    throw new Error(protocol + ": found " + matches.length + " matches. Check the dongle or specify --" + protocol + " /dev/serial/by-id/...");
  }
  const match = matches[0];
  if (saved && !match.link && match.id !== saved) {
    throw new Error(protocol + ": numbered port conflicts with saved USB identity. Check the binding before replacing hardware.");
  }
  return match;
}

export function updateEnv(text, values) {
  for (const [key, value] of Object.entries(values)) {
    const pattern = new RegExp("^[ \\t]*(?:export[ \\t]+)?" + key + "[ \\t]*=.*$", "gm");
    const line = key + "=" + value;
    text = pattern.test(text) ? text.replace(pattern, () => line) : text.trimEnd() + "\n" + line + "\n";
  }
  return text;
}

function configure([mode, zigbee, zwave]) {
  const text = readFileSync(existsSync(".env") ? ".env" : ".env.example", "utf8");
  const env = parseEnv(text);
  const ports = inventory();
  for (const p of ports) console.log(p.path, p.bridge, p.link || "(no by-id link)");
  const changes = {};
  const used = new Set();
  for (const [protocol, override] of Object.entries({ zigbee, zwave })) {
    const key = protocol.toUpperCase();
    const file = resolve(env.DATA_DIR || "data", protocol + "-usb.json");
    const saved = existsSync(file) && env.RADIO_USB_TRACKING !== "false"
      ? JSON.parse(readFileSync(file, "utf8")).id : undefined;
    const device = selectRadio(protocol, ports, { override, configured: env[key + "_ADAPTER_PATH"], saved });
    if (used.has(device.path)) throw new Error("Both protocols selected the same device");
    used.add(device.path);
    const path = device.link || device.path;
    console.log(protocol + " → " + path);
    if (mode === "check") continue;
    accessSync(path, constants.R_OK | constants.W_OK);
    changes[key + "_ADAPTER_PATH"] = JSON.stringify(path);
    changes[key + "_ENABLED"] = "true";
  }
  if (mode === "check") return;
  changes.HOST = "127.0.0.1";
  if (!env.API_TOKEN) changes.API_TOKEN = randomBytes(32).toString("hex");
  const updated = updateEnv(text, changes);
  if (!existsSync(".env") || updated !== text) {
    const tmp = ".env." + process.pid + ".tmp";
    writeFileSync(tmp, updated, { mode: 0o600, flag: "wx" });
    renameSync(tmp, ".env");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { configure(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
