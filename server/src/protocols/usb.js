import { SerialPort } from "serialport";
import { readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

function identity(port) {
  const fields = [port.vendorId, port.productId, port.serialNumber];
  if (!fields.every(value => value?.trim())) return null;
  return fields.map(value => value.trim().toUpperCase()).join(":");
}

// Enroll numbered ports after a successful handshake. Stable udev links
// and container device mappings already identify their target.
export async function locateRadio(config, list = () => SerialPort.list()) {
  const { port, usbBinding } = config;
  const windows = /^COM\d+$/i.test(port);
  if (!usbBinding || !(windows || /^\/dev\/tty(?:USB|ACM)\d+$/.test(port))) return { path: port };

  let saved;
  try {
    saved = JSON.parse(await readFile(usbBinding, "utf8"));
    if (typeof saved?.id !== "string" || !saved.id) throw new Error("Invalid USB radio binding");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const ports = await list();
  if (saved) {
    const matches = ports.filter(candidate => identity(candidate) === saved.id);
    if (!matches.length) throw new Error("Waiting for the registered USB radio to reconnect");
    if (matches.length > 1) throw new Error("Multiple serial ports match the registered USB radio");
    return { path: matches[0].path };
  }

  const candidate = ports.find(item => windows ? item.path.toUpperCase() === port.toUpperCase() : item.path === port);
  if (!candidate) throw new Error(`Waiting for initial radio connection on ${port}`);
  const id = identity(candidate);
  if (!id || ports.filter(item => identity(item) === id).length !== 1) {
    console.warn(`[usb] No unique USB identity on ${port}, using the configured path only`);
    return { path: port };
  }

  return {
    path: candidate.path,
    async remember() {
      const temp = usbBinding + "." + randomUUID() + ".tmp";
      try {
        await writeFile(temp, JSON.stringify({ id }) + "\n", { flag: "wx" });
        await rename(temp, usbBinding);
      } catch (error) {
        console.warn(`[usb] Could not save radio identity for ${port}: ${error.message}`);
      }
    },
  };
}
