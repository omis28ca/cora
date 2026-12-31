import { HttpError } from "../utils/errors.js";
import { recordRecovery } from "../devices/store.js";

export const SCAN_MS = 15_000;
export const MAX_DELAY_MS = 300_000;

// Manual and background checks share a single radio slot. Recovery timing
// belongs to the current driver session, never to a persisted device snapshot.
export function scheduleRecovery(protocol, { enabled, busy, devices, describe, select, ping }) {
  const abort = new AbortController();
  let timer;
  let nextScan;
  let active = null;

  async function run(device, source) {
    const { id } = describe(device);
    const startedAt = Date.now();
    let outcome = "error";
    active = device;
    try {
      const answered = await ping(device, abort.signal);
      if (abort.signal.aborted || answered == null) {
        throw new HttpError("Device or controller disconnected during retry", { status: 409 });
      }
      outcome = answered ? "responded" : "no-response";
      return { answered };
    } finally {
      active = null;
      recordRecovery(protocol, id, source, "ping", abort.signal.aborted ? "cancelled" : outcome, startedAt);
    }
  }

  function schedule() {
    if (!enabled || abort.signal.aborted) return;
    nextScan = Date.now() + SCAN_MS;
    timer = setTimeout(async () => {
      try {
        if (!active && !busy()) {
          const device = select();
          if (device) await run(device, "automatic");
        }
      } catch (error) {
        if (!abort.signal.aborted) console.warn(`[${protocol}] Recovery failed:`, error.message);
      } finally {
        schedule();
      }
    }, SCAN_MS);
    timer.unref?.();
  }

  schedule();
  return {
    stop() {
      abort.abort();
      clearTimeout(timer);
    },
    status() {
      const result = {};
      const paused = busy();
      for (const device of devices()) {
        const { id, due, mode, lastSeen, sleeping } = describe(device);
        const checking = active === device;
        // Project the first eligible scan. A busy radio can delay this slot.
        const nextRetry = !enabled || checking || paused || due == null ? null :
          nextScan + Math.max(0, Math.ceil((due - nextScan) / SCAN_MS)) * SCAN_MS;
        result[id] = {
          lastSeen, nextRetry, mode, enabled, paused, checking,
          canRetry: !paused && !active && !sleeping,
        };
      }
      return result;
    },
    async retryNow(id) {
      if (abort.signal.aborted || active || busy()) {
        throw new HttpError("Radio is busy. Try again shortly.", { status: 409 });
      }
      const device = Array.from(devices()).find(item => describe(item).id === id);
      if (!device) throw new HttpError("Unknown recovery device", { status: 404 });
      if (describe(device).sleeping) {
        throw new HttpError("Wake the device before retrying.", { status: 409 });
      }
      return run(device, "manual");
    },
  };
}
