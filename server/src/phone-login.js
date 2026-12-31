import { createHmac, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isIPv4 } from "node:net";
import { extractBearerToken, tokenMatches } from "./auth.js";

const cookieName = "__Host-cora";
const lifetime = 30 * 24 * 60 * 60 * 1000;
const validSecret = value => typeof value === "string" && /^[\w-]{43}$/.test(value);
const secret = () => randomBytes(32).toString("base64url");
const loopback = req => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);

// The Ubuntu proxy preserves Host and forwards the original scheme from loopback.
function secureOrigin(req) {
  if (!req.socket.encrypted && !(loopback(req) && req.headers["x-forwarded-proto"] === "https")) return null;
  const origin = "https://" + req.headers.host;
  if (req.headers.origin !== origin && (req.headers.origin || req.method !== "GET" || req.headers.upgrade)) return null;
  if (req.headers["sec-fetch-site"] === "cross-site") return null;
  return origin;
}

function clientName(ua = "") {
  const platform = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" :
    /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" :
    /Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /Edg/.test(ua) ? "Edge" : /Firefox|FxiOS/.test(ua) ? "Firefox" :
    /Chrome|CriOS/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "Browser";
  return [platform, browser].filter(Boolean).join(" · ");
}

// Only advertise the separate download listener set up by the Ubuntu installer.
async function certificateInfo(origin) {
  const folder = join(homedir(), ".local/share/cora/https");
  try {
    const ip = (await readFile(join(folder, "lan-ip"), "utf8")).trim();
    if (!isIPv4(ip) || origin !== "https://" + ip + ":8443") return null;
    const cert = new X509Certificate(await readFile(join(folder, "data/cora-public/CORA-Home-CA.crt")));
    return { url: "http://" + ip + ":8084/CORA-Home-CA.crt", fingerprint: cert.fingerprint256 };
  } catch { return null; }
}

export function createPhoneLogin(apiToken, storage, push) {
  let pending;
  let sessions = storage?.load() || [];
  const digest = value => createHmac("sha256", apiToken).update(value).digest("hex");
  const listeners = new Set();
  const save = () => storage?.save(sessions);
  if (sessions.some(item => !item.key)) {
    for (const item of sessions) item.key ||= randomUUID();
    save();
  }
  const issue = (origin, name = "", issuer) => {
    pending = { code: secret(), key: randomUUID(), name, issuer, origin, expires: Date.now() + 600000 };
    return pending;
  };

  function signIn(req, res, origin, name = "") {
    const token = secret();
    const created = Date.now();
    sessions = sessions.filter(item => item.expires > created);
    sessions.push({
      id: digest(token), key: randomUUID(), origin, name, client: clientName(req.headers["user-agent"]),
      created, lastSeen: created, expires: created + lifetime,
    });
    save();
    res.cookie(cookieName, token, {
      httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: lifetime,
    }).status(204).end();
  }

  function register(app) {
    if (!apiToken) return;
    app.post("/api/phone/issue", (req, res) => {
      res.set("Cache-Control", "no-store");
      const address = req.body?.address;
      if (!loopback(req) || req.headers.origin || req.headers["x-forwarded-for"] ||
          req.headers["x-forwarded-proto"] || !tokenMatches(extractBearerToken(req.headers.authorization), apiToken)) {
        return res.sendStatus(403);
      }
      if (!isIPv4(address)) return res.sendStatus(400);
      const { code } = issue("https://" + address + ":8443");
      res.json({ code });
    });

    app.post("/api/phone/redeem", (req, res) => {
      res.set("Cache-Control", "no-store");
      const origin = secureOrigin(req);
      const code = req.body?.code;
      if (!pending || pending.expires <= Date.now() || pending.origin !== origin ||
          !req.is("application/json") || !validSecret(code) || !tokenMatches(code, pending.code)) {
        return res.sendStatus(401);
      }
      const { name } = pending;
      pending = null;
      signIn(req, res, origin, name);
    });
  }

  // Mount only after the standard API authorization middleware.
  function registerAccess(app) {
    app.use("/api/access", (req, res, next) => {
      res.set("Cache-Control", "no-store");
      if (!apiToken || !secureOrigin(req)) {
        return res.status(403).json({ error: "Open CORA at its authenticated HTTPS address to manage sign-ins." });
      }
      next();
    });
    app.post("/api/access/session", (req, res) => {
      if (!tokenMatches(extractBearerToken(req.headers.authorization), apiToken)) return res.sendStatus(403);
      if (req.phone) return res.status(204).end();
      signIn(req, res, secureOrigin(req));
    });
    app.get("/api/access/certificate", async (req, res) => {
      res.json(await certificateInfo(secureOrigin(req)));
    });
    app.get("/api/access", (req, res) => {
      const now = Date.now();
      const devices = sessions.filter(item => item.expires > now).map(item => ({
        key: item.key, name: item.name, client: item.client || "Browser",
        created: item.created ?? item.expires - lifetime, lastSeen: item.lastSeen,
        expires: item.expires, current: req.phone === item,
      }));
      res.json({ devices, pending: pending?.expires > now ? pending.key : null });
    });
    app.post("/api/access/qr", (req, res) => {
      const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 60) : "";
      const { key, code, expires } = issue(secureOrigin(req), name, req.phone?.key);
      res.json({ key, code, expires });
    });
    app.delete("/api/access/qr/:key", (req, res) => {
      if (pending?.key === req.params.key) pending = null;
      res.status(204).end();
    });
    app.delete("/api/access/sessions/:key", (req, res) => {
      const target = sessions.find(item => item.key === req.params.key);
      if (!target) return res.status(404).json({ error: "Session already ended." });
      sessions = sessions.filter(item => item !== target);
      if (pending?.issuer === target.key) pending = null;
      save();
      for (const listener of listeners) listener(target.key);
      push?.revokeSession?.(target.key);
      if (target === req.phone) res.clearCookie(cookieName, { path: "/", secure: true, httpOnly: true, sameSite: "strict" });
      res.status(204).end();
    });
  }

  function authenticate(req) {
    const token = req.headers.cookie?.match(/(?:^|;\s*)__Host-cora=([^;]+)/)?.[1];
    if (!apiToken || !validSecret(token)) return null;
    const origin = secureOrigin(req);
    if (!origin) return null;
    const id = digest(token);
    const session = sessions.find(item => item.id === id && item.origin === origin && item.expires > Date.now());
    if (session && (!session.lastSeen || Date.now() - session.lastSeen >= 60000)) {
      session.lastSeen = Date.now();
      session.client = clientName(req.headers["user-agent"]);
      save();
    }
    return session;
  }
  return { register, registerAccess, authenticate, onRevoke(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  } };
}
