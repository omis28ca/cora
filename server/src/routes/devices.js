import { Router } from "express";
import { getDevice, getSnapshot, setDeviceAlias } from "../devices/store.js";
import { getPersistence } from "../persistence/index.js";
import { getProtocol } from "../protocols/index.js";

const router = Router();

const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

router.get("/devices", (req, res) => res.json(getSnapshot()));

router.put(
  "/devices/:deviceId/alias",
  asyncRoute(async (req, res) => {
    if (!Object.prototype.hasOwnProperty.call(req.body || {}, "alias")) {
      return res.status(400).json({ error: "alias is required" });
    }
    const target = getDevice(req.params.deviceId);
    if (!target) return res.status(404).json({ error: "device not found" });

    const persistence = getPersistence();
    if (!persistence) return res.status(503).json({ error: "Database is disabled" });

    const incoming = req.body.alias;
    const normalized = incoming == null ? null : String(incoming).trim();
    if (normalized && normalized.length > 120) {
      return res.status(400).json({ error: "alias must be 120 characters or fewer" });
    }

    if (!normalized) await persistence.removeDeviceAlias(req.params.deviceId);
    else await persistence.setDeviceAlias(req.params.deviceId, normalized);

    const updated = setDeviceAlias(req.params.deviceId, normalized || null);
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
