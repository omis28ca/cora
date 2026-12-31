import { Router } from "express";
import { getPersistence } from "../persistence/index.js";

const router = Router();

router.get("/events", (req, res) => {
  const persistence = getPersistence();
  if (!persistence) {
    return res.status(503).json({ error: "Database is disabled" });
  }

  const limit = Number(req.query.limit || 100);
  const protocol = req.query.protocol ? String(req.query.protocol) : undefined;
  const device = req.query.device ? String(req.query.device) : undefined;
  const events = persistence.listEvents({ limit, protocol, device, recoveryOnly: req.query.recoveryOnly === "true" });
  res.json({ events });
});

export default router;

