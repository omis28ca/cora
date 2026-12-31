import { getDevice, makeDeviceId, upsertDevice } from "../devices/store.js";
import { MAX_DELAY_MS, SCAN_MS, scheduleRecovery } from "./recovery.js";

const ROUTER_QUIET_MS = 10 * 60_000;
const PASSIVE_QUIET_MS = 25 * 60 * 60_000;

function canPing(device) {
  return device.type === "Router" && !/battery/i.test(device.powerSource);
}

function stored(device) {
  return getDevice(makeDeviceId("zigbee", device.ieeeAddr.toLowerCase()));
}

export function initialAvailability(device) {
  const previous = stored(device);
  const seen = Math.max(device.lastSeen || 0, previous?.lastSeen || 0);
  if (!canPing(device)) return Date.now() - seen >= PASSIVE_QUIET_MS ? "stale" : "online";
  if (previous?.availability === "offline") return "offline";
  return Date.now() - seen >= ROUTER_QUIET_MS ? "unknown" : "online";
}

export function startZigbeeRecovery(controller, busy, retryInterview, enabled = true) {
  const attempts = new WeakMap();
  const interviewAfter = new WeakMap();
  let stopped = false;

  async function refreshOutputs(device) {
    // Read responses pass through the normal converters. Never replay a set.
    for (const endpoint of device.endpoints ?? []) {
      for (const [cluster, attribute] of [["genOnOff", "onOff"], ["genLevelCtrl", "currentLevel"]]) {
        if (stopped || busy() || controller.getDeviceByIeeeAddr(device.ieeeAddr) !== device) return;
        if (!endpoint.supportsInputCluster(cluster)) continue;
        await endpoint.read(cluster, [attribute], { sendPolicy: "immediate" });
      }
    }
  }

  function onSeen({ device, reason }) {
    if (device.type === "Coordinator") return;
    const previous = stored(device);
    if (!previous) return;
    attempts.delete(device);
    const lastSeen = reason === "ping" ? Date.now() : device.lastSeen || Date.now();
    if (previous.availability !== "online" || lastSeen - (previous.lastSeen || 0) >= 60_000) {
      upsertDevice("zigbee", device.ieeeAddr.toLowerCase(), { availability: "online", lastSeen });
    }
    if (previous.availability === "offline" && canPing(device) && device.interviewState === "SUCCESSFUL") {
      void refreshOutputs(device).catch(error => console.warn("[zigbee] Value refresh failed:", error.message));
    }

    // Herdsman handles its own join interview. Retry a failed one only on
    // actual contact, so sleeping devices never accumulate queued requests.
    if (!enabled || reason === "deviceJoined" || device.interviewState !== "FAILED" || busy()) return;
    if (Date.now() < (interviewAfter.get(device) ?? 0)) return;
    interviewAfter.set(device, Date.now() + MAX_DELAY_MS);
    try {
      retryInterview(device);
    } catch (error) {
      console.warn("[zigbee] Could not start recovery interview:", error.message);
    }
  }

  function devices() {
    return controller.getDevicesIterator(item => item.type !== "Coordinator");
  }

  function describe(device) {
    const record = stored(device);
    const lastSeen = Math.max(device.lastSeen || 0, record?.lastSeen || 0);
    const attempt = attempts.get(device);
    const offline = record?.availability === "offline";
    const passive = !canPing(device);
    return {
      id: makeDeviceId("zigbee", device.ieeeAddr.toLowerCase()),
      mode: passive ? "passive" : offline || attempt ? "retry" : record?.availability || "unknown",
      lastSeen: lastSeen || null,
      due: passive ? null : attempt?.due ?? (offline ? 0 : lastSeen + ROUTER_QUIET_MS),
    };
  }

  function select() {
    let selected;
    let earliest = Infinity;
    const now = Date.now();
    for (const device of devices()) {
      if (device.interviewState === "IN_PROGRESS") return;
      const record = stored(device);
      if (!record) continue;
      const { lastSeen, due } = describe(device);
      if (!canPing(device)) {
        if (now - lastSeen >= PASSIVE_QUIET_MS && record.availability !== "stale") {
          upsertDevice("zigbee", device.ieeeAddr.toLowerCase(), { availability: "stale" });
        }
        continue;
      }
      if (due <= now && due < earliest) {
        earliest = due;
        selected = device;
      }
    }
    return selected;
  }

  async function ping(selected, signal) {
    const radioId = selected.ieeeAddr.toLowerCase();
    const prior = attempts.get(selected);
    const delay = Math.min((prior?.delay ?? SCAN_MS) * 2, MAX_DELAY_MS);
    const attempt = { delay, due: Date.now() + delay };
    if (canPing(selected)) attempts.set(selected, attempt);
    let answered = false;
    try {
      // false enables herdsman's route recovery on its read-only Basic request.
      await selected.ping(false);
      answered = true;
    } catch {
      // A missed read is expected when a device is powered off.
    }
    if (signal.aborted || controller.getDeviceByIeeeAddr(radioId) !== selected || !stored(selected)) return;
    if (canPing(selected) && attempts.get(selected) !== attempt) return true;
    if (answered) {
      onSeen({ device: selected, reason: "ping" });
    } else if (enabled && prior && stored(selected).availability !== "offline") {
      upsertDevice("zigbee", radioId, { availability: "offline" });
      console.info(`[zigbee] ${radioId} missed two checks, continuing automatic retries`);
    }
    return answered;
  }

  controller.on("lastSeenChanged", onSeen);
  const recovery = scheduleRecovery("zigbee", { enabled, busy, devices, describe, select, ping });
  return {
    ...recovery,
    stop() {
      stopped = true;
      recovery.stop();
      controller.off("lastSeenChanged", onSeen);
    },
  };
}
