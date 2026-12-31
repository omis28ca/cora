import * as webpush from "web-push";
import { ECDH } from "node:crypto";
import { Router } from "express";

// Never let a subscription turn the server into a relay to arbitrary URLs.
function validSubscription(sub) {
  try {
    if (typeof sub.endpoint !== "string" || sub.endpoint.length > 4096) return false;
    const url = new URL(sub.endpoint);
    // Chromium embeds can use the FCM staging endpoint.
    const chromiumStaging = url.hostname === "jmt17.google.com" && url.pathname.startsWith("/fcm/send/");
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash ||
        (!chromiumStaging && !/^(?:fcm\.googleapis\.com|(?:[\w-]+\.)*push\.services\.mozilla\.com|(?:[\w-]+\.)*notify\.windows\.com|(?:[\w-]+\.)*push\.apple\.com)$/.test(url.hostname))) return false;
    if (!/^[\w-]{22}$/.test(sub.keys.auth) || !/^[\w-]{87}$/.test(sub.keys.p256dh)) return false;
    ECDH.convertKey(Buffer.from(sub.keys.p256dh, "base64url"), "prime256v1");
    return true;
  } catch {
    return false;
  }
}

export function createPush(storage, send = webpush.sendNotification) {
  const router = Router();
  if (!storage) {
    router.use((req, res) => res.status(503).json({ error: "Push requires SQLite storage." }));
    return { router, notify() {}, close() {} };
  }
  const state = storage.load() || { keys: webpush.generateVAPIDKeys(), subscriptions: [] };
  const { keys, subscriptions } = state;
  storage.save(state);
  let closed = false;
  function remove(sub) {
    const index = subscriptions.indexOf(sub);
    if (index < 0 || closed) return;
    subscriptions.splice(index, 1);
    storage.save(state);
  }
  async function deliver(sub, message) {
    try {
      await send(sub, JSON.stringify(message), {
        vapidDetails: { ...keys, subject: process.env.PUSH_SUBJECT || "mailto:cora@localhost.localdomain" },
        TTL: 900, timeout: 12000, urgency: "high",
      });
      return true;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) remove(sub);
      console.warn("[push] delivery failed", error.statusCode || error.code || "unknown");
      return false;
    }
  }
  router.get("/key", (req, res) => res.json({ publicKey: keys.publicKey }));
  router.post("/:action", async (req, res, next) => {
    try {
      const { action } = req.params;
      const sub = req.body;
      if (!req.is("application/json") || !validSubscription(sub))
        return res.status(400).json({ error: "Invalid subscription or unsupported push provider." });
      const existing = subscriptions.find(s => s.endpoint === sub.endpoint);
      const matched = existing && existing.keys.auth === sub.keys.auth && existing.keys.p256dh === sub.keys.p256dh;
      if (matched && req.phone && existing.session !== req.phone.key && ["status", "subscribe"].includes(action)) {
        existing.session = req.phone.key;
        storage.save(state);
      }
      if (action === "status") return res.json({ enabled: Boolean(matched) });
      if (action === "subscribe") {
        if (!matched) {
          if (!existing && subscriptions.length >= 100) return res.status(409).json({ error: "Subscription limit reached." });
          const entry = { endpoint: sub.endpoint, keys: { auth: sub.keys.auth, p256dh: sub.keys.p256dh }, session: req.phone?.key };
          subscriptions.splice(existing ? subscriptions.indexOf(existing) : subscriptions.length, existing ? 1 : 0, entry);
          storage.save(state);
        }
        return res.json({ enabled: true });
      }
      if (action === "unsubscribe") {
        if (matched) remove(existing);
        return res.json({ enabled: false });
      }
      if (action === "test" && matched) {
        const ok = await deliver(existing, { title: "CORA · Test notification", body: "Device alerts are enabled on this browser." });
        if (ok) return res.json({ sent: true });
        return res.status(502).json({ error: "Push delivery failed. Check server connectivity or enable alerts again." });
      }
      return res.status(404).json({ error: "Subscription not found. Enable alerts again." });
    } catch (error) { next(error); }
  });

  async function notify(event) {
    if (closed || event.type !== "availability" || !["zigbee", "zwave"].includes(event.protocol) ||
        !["offline", "online"].includes(event.availability) || event.previous === event.availability ||
        !event.previous || (event.previous === "stale" && event.availability === "online")) return;
    const protocol = event.protocol === "zwave" ? "Z-Wave" : "Zigbee";
    const name = String(event.name || event.device).slice(0, 140);
    const model = event.model && !name.includes(event.model) ? " (" + String(event.model).slice(0, 60) + ")" : "";
    const message = {
      title: "CORA · " + protocol + (event.availability === "online" ? " back online" : " offline"),
      body: name + model, timestamp: event.timestamp,
    };
    await Promise.allSettled(subscriptions.map(sub => deliver(sub, message)));
  }
  function revokeSession(key) {
    subscriptions.filter(sub => sub.session === key).forEach(remove);
  }
  return { router, notify, revokeSession, close() { closed = true; } };
}
