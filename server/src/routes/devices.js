import { Router } from "express";
import { randomUUID } from "node:crypto";
import { getDevice, getSnapshot, setDeviceAlias, setDeviceOrder, setHomeCategories, setHomeLayout } from "../devices/store.js";
import { getPersistence } from "../persistence/index.js";
import { getProtocol } from "../protocols/index.js";

const router = Router();
const homeOptions = {
  homeCategory: ["pool", "lights", "climate", "outlets", "fan", "tv", "solar", "locks", "sensors", "other"],
  homeIcon: ["pool", "light", "thermostat", "outlet", "fan", "tv", "solar", "lock", "sensor", "chip",
    "sun", "power", "wifi", "jets", "remote", "switch", "door", "water"],
};

const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

router.get("/devices", (req, res) => res.json(getSnapshot()));

router.put("/home/categories/:key/order", (req, res) => {
  if (!getPersistence()) return res.status(503).json({ error: "Database is disabled" });
  const { key } = req.params;
  const ids = req.body?.ids;
  if (!homeOptions.homeCategory.includes(key) && !getSnapshot().homeCategories.some(item => item.key === key)) {
    return res.status(404).json({ error: "Category no longer exists." });
  }
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.some(id => {
    const device = typeof id === "string" && getDevice(id);
    return !device || (device.homeCategory && device.homeCategory !== key);
  })) {
    return res.status(400).json({ error: "Invalid or outdated device list. Please try again." });
  }
  setDeviceOrder(key, ids);
  res.json({ category: key, ids });
});

router.put("/home/layout", (req, res) => {
  if (!getPersistence()) return res.status(503).json({ error: "Database is disabled" });
  const layout = req.body?.homeLayout;
  const allowed = new Set([...homeOptions.homeCategory, ...getSnapshot().homeCategories.map(item => item.key)]);
  if (!Array.isArray(layout) || ![0, 6].includes(layout.length)) {
    return res.status(400).json({ error: "Expected six category positions or an empty layout." });
  }
  for (const key of layout) {
    if (key !== null && !allowed.delete(key)) {
      return res.status(400).json({ error: "Unknown or duplicate category. Please try again." });
    }
  }
  setHomeLayout(layout);
  res.json({ homeLayout: layout });
});

function saveCategory(req, res) {
  if (!getPersistence()) return res.status(503).json({ error: "Database is disabled" });
  const { homeCategories, devices } = getSnapshot();
  const key = req.params.key;
  if (key && !homeCategories.some(item => item.key === key)) {
    return res.status(404).json({ error: "Category no longer exists" });
  }
  if (req.method === "DELETE") {
    if (devices.some(device => device.homeCategory === key)) {
      return res.status(409).json({ error: "Move the devices to another category first." });
    }
    const remaining = homeCategories.filter(item => item.key !== key);
    setHomeCategories(remaining);
    return res.json({ homeCategories: remaining });
  }
  const label = typeof req.body?.label === "string" ? req.body.label.trim().replace(/\s+/g, " ") : "";
  if (!label || label.length > 32) return res.status(400).json({ error: "Enter a category name up to 32 characters." });
  const icon = req.body.icon;
  if (!homeOptions.homeIcon.includes(icon)) return res.status(400).json({ error: "Choose a category icon." });
  const reserved = [...homeOptions.homeCategory, "pool & spa", "tvs"];
  if (reserved.includes(label.toLowerCase()) ||
      homeCategories.some(item => item.key !== key && item.label.toLowerCase() === label.toLowerCase())) {
    return res.status(409).json({ error: "That category name is already in use." });
  }
  const category = { key: key || "custom-" + randomUUID(), label, icon };
  const next = key ? homeCategories.map(item => item.key === key ? category : item) : [...homeCategories, category];
  setHomeCategories(next);
  res.status(key ? 200 : 201).json({ category, homeCategories: next });
}

router.post("/home/categories", saveCategory);
router.put("/home/categories/:key", saveCategory);
router.delete("/home/categories/:key", saveCategory);

router.put(
  ["/devices/:deviceId/alias", "/devices/:deviceId/display"],
  asyncRoute(async (req, res) => {
    const categoryOnly = req.path.endsWith("/display") && Object.hasOwn(req.body || {}, "homeCategory") &&
      !Object.hasOwn(req.body, "alias");
    if (!categoryOnly && !Object.prototype.hasOwnProperty.call(req.body || {}, "alias")) {
      return res.status(400).json({ error: "alias is required" });
    }
    const target = getDevice(req.params.deviceId);
    if (!target) return res.status(404).json({ error: "device not found" });

    const persistence = getPersistence();
    if (!persistence) return res.status(503).json({ error: "Database is disabled" });

    const display = {};
    for (const [key, choices] of Object.entries(homeOptions)) {
      if (!Object.hasOwn(req.body, key)) continue;
      const custom = key === "homeCategory" && getSnapshot().homeCategories.some(item => item.key === req.body[key]);
      if (req.body[key] !== null && !choices.includes(req.body[key]) && !custom) {
        return res.status(400).json({ error: "Invalid " + key });
      }
      display[key] = req.body[key];
    }
    if (categoryOnly) {
      const device = setDeviceAlias(target.id, target.alias, display);
      return res.json({ ok: true, device });
    }
    const incoming = req.body.alias;
    const normalized = incoming == null ? null : String(incoming).trim();
    if (normalized && normalized.length > 120) {
      return res.status(400).json({ error: "alias must be 120 characters or fewer" });
    }

    if (!normalized) await persistence.removeDeviceAlias(req.params.deviceId);
    else await persistence.setDeviceAlias(req.params.deviceId, normalized);

    const updated = setDeviceAlias(req.params.deviceId, normalized || null, display);
    res.json({ ok: true, device: updated });
  })
);

// Body: { payload: { state: "ON" }, endpoint?: "left" | 1 }
router.post(
  "/devices/zigbee/:deviceId/command",
  asyncRoute(async (req, res) => {
    const { payload, endpoint } = req.body;
    if (!payload || typeof payload !== "object") {
      return res.status(400).json({ error: "payload must be an object" });
    }
    const result = await getProtocol("zigbee").sendCommand(req.params.deviceId, payload, { endpoint });
    res.json({ ok: true, ...result });
  })
);

// Body: { valueId: { commandClass, endpoint, property, propertyKey? }, value, options? }
router.post(
  "/devices/zwave/:nodeId/value",
  asyncRoute(async (req, res) => {
    const { valueId, value, options } = req.body;
    if (!valueId || !("value" in req.body)) {
      return res.status(400).json({ error: "valueId and value are required" });
    }
    const result = await getProtocol("zwave").sendCommand(req.params.nodeId, valueId, value, options);
    res.json({ ok: true, ...result });
  })
);

// Body: { payload: { on: true }, options? }
router.post(
  "/devices/matter/:deviceId/command",
  asyncRoute(async (req, res) => {
    const { payload, options } = req.body;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return res.status(400).json({ error: "payload must be an object" });
    }
    const result = await getProtocol("matter").sendCommand(req.params.deviceId, payload, options || {});
    res.json({ ok: true, ...result });
  })
);

// Body: { payload: { level: 80 }, options? }
router.post(
  "/devices/ble/:deviceId/command",
  asyncRoute(async (req, res) => {
    const { payload, options } = req.body;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return res.status(400).json({ error: "payload must be an object" });
    }
    const result = await getProtocol("ble").sendCommand(req.params.deviceId, payload, options || {});
    res.json({ ok: true, ...result });
  })
);

// Body: { state: { temperature: 21.7 }, metadata? }
router.post(
  "/devices/matter/:deviceId/state",
  asyncRoute(async (req, res) => {
    const { state, metadata } = req.body;
    if (!state || typeof state !== "object" || Array.isArray(state)) {
      return res.status(400).json({ error: "state must be an object" });
    }
    const result = await getProtocol("matter").ingestState(req.params.deviceId, state, metadata || {});
    res.json({ ok: true, ...result });
  })
);

// Body: { state: { battery: 88 }, metadata? }
router.post(
  "/devices/ble/:deviceId/state",
  asyncRoute(async (req, res) => {
    const { state, metadata } = req.body;
    if (!state || typeof state !== "object" || Array.isArray(state)) {
      return res.status(400).json({ error: "state must be an object" });
    }
    const result = await getProtocol("ble").ingestState(req.params.deviceId, state, metadata || {});
    res.json({ ok: true, ...result });
  })
);

export default router;
