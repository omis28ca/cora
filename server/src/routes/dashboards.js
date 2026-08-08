import { Router } from "express";
import { getPersistence } from "../persistence/index.js";

const router = Router();

const DEFAULT_LAYOUTS = {
  version: 1,
  currentArea: "overview",
  areas: {
    overview: [],
  },
};

function normalizeWidget(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : null;
  const type = typeof raw.type === "string" && raw.type.trim() ? raw.type.trim() : null;
  if (!id || !type) return null;
  return {
    id,
    type,
    title: typeof raw.title === "string" ? raw.title : "",
    config: raw.config && typeof raw.config === "object" && !Array.isArray(raw.config) ? raw.config : {},
  };
}

function normalizeLayouts(value) {
  const candidate = value && typeof value === "object" ? value : {};
  const areasInput = candidate.areas && typeof candidate.areas === "object" ? candidate.areas : {};
  const areas = {};
  for (const [areaName, widgets] of Object.entries(areasInput)) {
    const key = String(areaName || "").trim();
    if (!key || !Array.isArray(widgets)) continue;
    areas[key] = widgets.map(normalizeWidget).filter(Boolean);
  }
  if (!areas.overview) areas.overview = [];

  const currentArea =
    typeof candidate.currentArea === "string" && candidate.currentArea in areas
      ? candidate.currentArea
      : "overview";

  return {
    version: 1,
    currentArea,
    areas,
  };
}

router.get("/dashboard-layouts", async (req, res) => {
  const persistence = getPersistence();
  if (!persistence) {
    return res.status(503).json({ error: "Database is disabled" });
  }
  const stored = await persistence.getDashboardLayouts();
  res.json(normalizeLayouts(stored || DEFAULT_LAYOUTS));
});

router.put("/dashboard-layouts", async (req, res) => {
  const persistence = getPersistence();
  if (!persistence) {
    return res.status(503).json({ error: "Database is disabled" });
  }
  const layouts = normalizeLayouts(req.body);
  await persistence.saveDashboardLayouts(layouts);
  res.json(layouts);
});

export default router;

