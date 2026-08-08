import { onDeviceEvent } from "../devices/store.js";
import { executeAction } from "../protocols/index.js";
import { listRules } from "./store.js";

// Get a nested value from an object via a dot path, e.g. "state.occupancy"
function getPath(obj, dotPath) {
  if (!dotPath) return obj;
  return dotPath.split(".").reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

export function compare(operator, actual, expected, previous) {
  switch (operator) {
    case "==":
      return actual === expected;
    case "!=":
      return actual !== expected;
    case ">":
      return actual > expected;
    case "<":
      return actual < expected;
    case ">=":
      return actual >= expected;
    case "<=":
      return actual <= expected;
    case "changed":
      return !Object.is(actual, previous);
    default:
      return false;
  }
}

// Tracks, per rule id, whether the trigger condition was already true last time
// we checked — so a rule only *fires* on the transition into "true", not on
// every retained-message replay or repeated sensor report.
const lastMatched = new Map();

export async function evaluateEvent(event, dependencies = {}) {
  if (event.type !== "state") return;
  const loadRules = dependencies.listRules || listRules;
  const runAction = dependencies.executeAction || executeAction;
  const rules = await loadRules();

  for (const rule of rules) {
    if (!rule.enabled) continue;
    const { trigger } = rule;
    if (trigger.protocol !== event.protocol) continue;
    if (trigger.device !== event.device) continue;
    if (event.protocol === "zwave" && trigger.path && trigger.path !== event.path) continue;

    const usesStatePath = ["zigbee", "matter", "ble"].includes(event.protocol) || (event.protocol === "mqtt" && trigger.path);
    const actual = usesStatePath ? getPath(event.state, trigger.path) : event.value;
    const previous = usesStatePath ? getPath(event.previous, trigger.path) : event.previousValue;

    const isMatch = compare(trigger.operator, actual, trigger.value, previous);
    const wasMatch = lastMatched.get(rule.id) || false;
    lastMatched.set(rule.id, isMatch);

    // Only fire on the rising edge (false -> true), so a light doesn't get
    // told to turn on again on every single motion-sensor heartbeat.
    if (isMatch && (trigger.operator === "changed" || !wasMatch)) {
      console.log(`[rules] "${rule.name}" fired`);
      for (const action of rule.actions) {
        try {
          await runAction(action);
        } catch (error) {
          console.error(`[rules] "${rule.name}" action for ${action.device} failed: ${error.message}`);
        }
      }
    }
  }
}

export function startRulesEngine() {
  const unsubscribe = onDeviceEvent((event) => {
    evaluateEvent(event).catch((err) =>
      console.error("[rules] evaluation error:", err)
    );
  });
  console.log("[rules] engine started");
  return unsubscribe;
}
