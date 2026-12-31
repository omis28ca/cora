import { NodeStatus } from "zwave-js";
import { MAX_DELAY_MS, SCAN_MS, scheduleRecovery } from "./recovery.js";

export function startDeadNodeRecovery(controller, busy, enabled = true) {
  const attempts = new WeakMap();
  const contacts = new WeakMap();

  function* devices() {
    for (const node of controller.nodes.values()) {
      if (node.id !== controller.ownNodeId) yield node;
    }
  }

  function describe(node) {
    const sleeping = node.status === NodeStatus.Asleep || (node.canSleep && node.status !== NodeStatus.Awake);
    const dead = node.status === NodeStatus.Dead && !sleeping;
    return {
      id: "zwave:" + node.id,
      mode: sleeping ? "passive" : dead ? "retry" : node.status === NodeStatus.Unknown ? "unknown" : "online",
      lastSeen: Math.max(Number(new Date(node.lastSeen)) || 0, contacts.get(node) || 0) || null,
      due: dead ? attempts.get(node)?.due ?? 0 : null,
      sleeping,
    };
  }

  function select() {
    let selected;
    let earliest = Infinity;
    const now = Date.now();
    for (const node of devices()) {
      const { due } = describe(node);
      if (due == null) attempts.delete(node);
      else if (due <= now && due < earliest) {
        selected = node;
        earliest = due;
      }
    }
    return selected;
  }

  async function ping(node, signal) {
    const delay = Math.min((attempts.get(node)?.delay ?? SCAN_MS) * 2, MAX_DELAY_MS);
    attempts.set(node, { delay, due: Date.now() + delay });
    const answered = await node.ping(true);
    if (signal.aborted || controller.nodes.get(node.id) !== node) return;
    if (!answered) {
      console.info(`[zwave] Node ${node.id} did not answer recovery ping`);
      return false;
    }

    attempts.delete(node);
    contacts.set(node, Date.now());
    console.info(`[zwave] Node ${node.id} answered recovery ping`);
    if (node.ready && !busy()) {
      void node.refreshValues().catch(error => console.warn("[zwave] Value refresh failed:", error.message));
    }
    return true;
  }

  return scheduleRecovery("zwave", { enabled, busy, devices, describe, select, ping });
}
