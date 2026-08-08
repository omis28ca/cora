import { Router } from "express";
import { getProtocol } from "../protocols/index.js";

const router = Router();
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

router.get(
  "/mqtt/subscriptions",
  asyncRoute(async (req, res) => {
    res.json({ subscriptions: getProtocol("mqtt").listSubscriptions() });
  })
);

router.post(
  "/mqtt/publish",
  asyncRoute(async (req, res) => {
    const { topic, payload, options } = req.body;
    if (typeof topic !== "string" || !topic.trim()) {
      return res.status(400).json({ error: "topic is required" });
    }
    const result = await getProtocol("mqtt").sendCommand(topic, payload, options || {});
    res.json({ ok: true, ...result });
  })
);

router.post(
  "/mqtt/subscribe",
  asyncRoute(async (req, res) => {
    const { topic, qos } = req.body;
    if (typeof topic !== "string" || !topic.trim()) {
      return res.status(400).json({ error: "topic is required" });
    }
    const result = await getProtocol("mqtt").subscribe(topic, qos);
    res.json({ ok: true, ...result });
  })
);

router.post(
  "/mqtt/unsubscribe",
  asyncRoute(async (req, res) => {
    const { topic } = req.body;
    if (typeof topic !== "string" || !topic.trim()) {
      return res.status(400).json({ error: "topic is required" });
    }
    const result = await getProtocol("mqtt").unsubscribe(topic);
    res.json({ ok: true, ...result });
  })
);

export default router;

