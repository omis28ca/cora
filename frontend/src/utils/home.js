// Keep commands attached to the real controller even when a separate sensor
// supplies the water temperature. All original devices remain in the menu.
export function poolZones(devices) {
  const zones = [];
  for (const name of ["Pool", "Spa"]) {
    const members = devices.filter(item =>
      (/spa\b|hot ?tub|jacuzzi|jets/i.test(item.name) ? "Spa" : "Pool") === name
    );
    const controllers = members.filter(item => item.setpoint);
    const sensors = members.filter(item => item.temperature);
    const primary = controllers[0] || sensors[0];
    if (!primary) continue;
    const actions = members.filter(item => item !== primary && item.power && /jets?|light|lamp/i.test(item.name));
    zones.push({
      name, primary,
      temperature: primary.temperature || (sensors.length === 1 ? sensors[0].temperature : null),
      actions: actions.slice(0, 2)
    });
  }
  return zones;
}

export function degrees(metric, unit) {
  const fahrenheit = /F$/i.test(metric.unit);
  if (fahrenheit === (unit === "°F")) return metric.value;
  return fahrenheit ? (metric.value - 32) / 1.8 : metric.value * 1.8 + 32;
}

// Percentages of the full display, including the bezel.
const positions = {
  pool: [26.6, 21], lights: [73.1, 21],
  solar: [13.8, 49.7], outlets: [86.2, 49.7],
  fan: [25.5, 76.2], tv: [74.4, 76.2],
};

export function ringSlots(groups, selected, layout = []) {
  const slots = Object.keys(positions);
  const remaining = new Map(groups.map(group => [group.key, group]));
  function take(key) {
    const group = remaining.get(key);
    remaining.delete(key);
    return group;
  }
  const visible = slots.map((_, index) => take(layout[index]));
  slots.forEach((key, index) => visible[index] ||= take(key));
  // Prefer genuinely empty slots over positions reserved for absent categories.
  for (const group of remaining.values()) {
    let index = visible.findIndex((item, i) => !item && !layout[i]);
    if (index < 0) index = visible.indexOf(undefined);
    if (index < 0) break;
    visible[index] = group;
  }
  if (selected && !visible.includes(selected)) visible[5] = selected;
  return visible.map((group, index) => {
    const [x, y] = positions[slots[index]];
    return { group, x, y, index };
  });
}

export function ringLayout(groups, selected, layout) {
  return ringSlots(groups, selected, layout).filter(slot => slot.group);
}

export function swapSlots(slots, from, to, previous = []) {
  const keys = slots.map(slot => slot.group?.key ?? null);
  [keys[from], keys[to]] = [keys[to], keys[from]];
  // Keep assignments for temporarily empty categories when their slot is free.
  return keys.map((key, i) => key ?? (previous[i] && !keys.includes(previous[i]) ? previous[i] : null));
}
// A sleeping radio isn't necessarily unreachable. Only flag it when the
// adapter reports missed contact, or the automatic retry loop is active.
export function radioAlerts(models, recovery, controllers, connected) {
  const alerts = {};
  for (const { id, protocol, raw } of models) {
    if (protocol !== "zigbee" && protocol !== "zwave") continue;
    const controller = controllers[protocol];
    if (protocol === "zwave" && Number(raw.radioId) === controller?.ownNodeId) continue;
    if (!connected || controller?.status !== "ready") alerts[id] = "Radio offline";
    else if (["offline", "dead"].includes(raw.availability) || raw.status === "Dead") alerts[id] = "Offline";
    else if (raw.availability === "stale") alerts[id] = "Awaiting check-in";
    else if (recovery?.[id]?.mode === "retry") alerts[id] = "Retry scheduled";
  }
  return alerts;
}
