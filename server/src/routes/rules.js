import { Router } from "express";
import { listRules, createRule, updateRule, deleteRule } from "../rules/store.js";

const router = Router();
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

router.get("/rules", asyncRoute(async (req, res) => {
  res.json(await listRules());
}));

router.post("/rules", asyncRoute(async (req, res) => {
  const rule = await createRule(req.body);
  res.status(201).json(rule);
}));

router.put("/rules/:id", asyncRoute(async (req, res) => {
  const rule = await updateRule(req.params.id, req.body);
  if (!rule) return res.status(404).json({ error: "not found" });
  res.json(rule);
}));

router.delete("/rules/:id", asyncRoute(async (req, res) => {
  const ok = await deleteRule(req.params.id);
  if (!ok) return res.status(404).json({ error: "not found" });
  res.status(204).end();
}));

export default router;
