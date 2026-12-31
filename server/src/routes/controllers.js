import { Router } from "express";
import { pruneVirtualDevices } from "../devices/store.js";
import { getProtocol } from "../protocols/index.js";

const router = Router();
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

router.get("/controllers/recovery", (req, res) => {
  res.set("Cache-Control", "no-store").json({
    now: Date.now(),
    devices: {
      ...getProtocol("zigbee").recovery?.status(),
      ...getProtocol("zwave").recovery?.status(),
    },
  });
});

for (const protocol of ["zigbee", "zwave"]) {
  router.post(
    `/controllers/${protocol}/devices/:deviceId/retry`,
    asyncRoute(async (req, res) => {
      const recovery = getProtocol(protocol).recovery;
      if (!recovery) return res.status(503).json({ error: "Controller is not ready" });
      const id = req.params.deviceId.replace(new RegExp(`^${protocol}:`, "i"), "").toLowerCase();
      res.json(await recovery.retryNow(`${protocol}:${id}`));
    })
  );
}

router.post(
  "/controllers/zigbee/permit-join",
  asyncRoute(async (req, res) => {
    const result = await getProtocol("zigbee").permitJoin(req.body.seconds ?? 180);
    res.json({ ok: true, ...result });
  })
);

router.post(
  "/controllers/zigbee/devices/:deviceId/interview",
  asyncRoute(async (req, res) => {
    res.status(202).json({ ok: true, ...(await getProtocol("zigbee").interview(req.params.deviceId)) });
  })
);

router.delete(
  "/controllers/zigbee/devices/:deviceId",
  asyncRoute(async (req, res) => {
    const result = await getProtocol("zigbee").remove(req.params.deviceId, req.query.force === "true");
    res.json({ ok: true, ...result });
  })
);

router.post(
  "/controllers/zigbee/backup",
  asyncRoute(async (req, res) => res.json({ ok: true, ...(await getProtocol("zigbee").backup()) }))
);

router.post(
  "/controllers/zwave/include",
  asyncRoute(async (req, res) => {
    res.status(202).json({ ok: true, ...(await getProtocol("zwave").beginInclusion()) });
  })
);

router.post(
  "/controllers/zwave/exclude",
  asyncRoute(async (req, res) => {
    res.status(202).json({ ok: true, ...(await getProtocol("zwave").beginExclusion()) });
  })
);

router.post(
  "/controllers/zwave/stop",
  asyncRoute(async (req, res) => res.json({ ok: true, ...(await getProtocol("zwave").stopOperation()) }))
);

router.post(
  "/controllers/zwave/inclusion/respond",
  asyncRoute(async (req, res) => {
    res.json({ ok: true, ...getProtocol("zwave").respondToInclusion(req.body) });
  })
);

router.post(
  "/controllers/zwave/devices/:nodeId/interview",
  asyncRoute(async (req, res) => {
    res.status(202).json({ ok: true, ...getProtocol("zwave").interview(req.params.nodeId) });
  })
);

router.post(
  "/controllers/zwave/devices/:nodeId/rebuild-routes",
  asyncRoute(async (req, res) => {
    res.status(202).json({ ok: true, ...(await getProtocol("zwave").rebuildRoutes(req.params.nodeId)) });
  })
);

router.delete(
  "/controllers/zwave/devices/:nodeId/failed",
  asyncRoute(async (req, res) => {
    res.json({ ok: true, ...(await getProtocol("zwave").removeFailed(req.params.nodeId)) });
  })
);

router.post(
  "/controllers/zwave/backup",
  asyncRoute(async (req, res) => res.json({ ok: true, ...(await getProtocol("zwave").backup()) }))
);

router.post(
  "/controllers/zwave/restore",
  asyncRoute(async (req, res) => {
    res.json({ ok: true, ...(await getProtocol("zwave").restore(req.body.confirm)) });
  })
);

router.get(
  "/controllers/matter/nodes",
  asyncRoute(async (req, res) => {
    const nodes = await getProtocol("matter").refreshNodes();
    res.json({ ok: true, nodes });
  })
);

router.post(
  "/controllers/matter/discover",
  asyncRoute(async (req, res) => {
    const result = await getProtocol("matter").discover({ timeoutSeconds: req.body?.timeoutSeconds });
    res.json({ ok: true, ...result });
  })
);

router.post(
  "/controllers/matter/commission",
  asyncRoute(async (req, res) => {
    const result = await getProtocol("matter").commission(req.body || {});
    res.status(202).json({ ok: true, ...result });
  })
);

router.delete(
  "/controllers/matter/devices/:deviceId",
  asyncRoute(async (req, res) => {
    const result = await getProtocol("matter").decommission(req.params.deviceId, {
      force: req.query.force === "true",
    });
    res.json({ ok: true, ...result });
  })
);

router.post(
  "/controllers/:protocol/cleanup-virtual",
  asyncRoute(async (req, res) => {
    const protocol = String(req.params.protocol || "");
    if (!["matter", "ble"].includes(protocol)) {
      return res.status(400).json({ error: "protocol must be matter or ble" });
    }
    // Ensure protocol exists and is configured before cleanup.
    getProtocol(protocol);
    const olderThanSeconds = Number(req.body?.olderThanSeconds ?? 86400);
    const dryRun = Boolean(req.body?.dryRun);
    const olderThanMs = Math.max(0, Number.isFinite(olderThanSeconds) ? olderThanSeconds * 1000 : 86400000);
    const removed = pruneVirtualDevices(protocol, { olderThanMs, dryRun });
    res.json({ ok: true, protocol, dryRun, olderThanSeconds, removed, count: removed.length });
  })
);

export default router;

