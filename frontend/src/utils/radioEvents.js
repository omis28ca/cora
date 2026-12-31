export function availabilityMessage(event) {
  const protocol = event.protocol === "zwave" ? "Z-Wave" : "Zigbee";
  const name = event.name || event.device;
  const model = event.model && !name.includes(event.model) ? ` (${event.model})` : "";
  const change = {
    offline: "went offline",
    stale: "has not checked in",
    online: event.previous === "stale" ? "checked in again" : "is back online",
  }[event.availability];
  return `${protocol} · ${name}${model} ${change}`;
}

export function recoveryMessage(event) {
  const source = event.source === "manual" ? "Manual" : "Automatic";
  const result = {
    responded: event.action === "ping" ? "Device responded" : "Completed",
    "no-response": "No response",
    cancelled: "Cancelled",
    error: "Failed",
  }[event.outcome];
  return `${source} ${event.action} · ${result} · ${(event.durationMs / 1000).toFixed(1)} s`;
}
