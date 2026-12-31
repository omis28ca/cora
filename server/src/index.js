import "dotenv/config";
import express from "express";
import { existsSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import http from "http";

import { extractBearerToken, originAllowed, tokenMatches } from "./auth.js";
import { loadConfig } from "./config.js";
import { configureDevicePersistence, getSnapshot, hydrateSnapshot, onDeviceEvent } from "./devices/store.js";
import { createPush } from "./push.js";
import { createPhoneLogin } from "./phone-login.js";
import { configureProtocols, startProtocols, stopProtocols } from "./protocols/index.js";
import { startRulesEngine } from "./rules/engine.js";
import { configureRulesPath, configureRulesRepository, readRulesFileForMigration } from "./rules/store.js";
import { attachWebSocket } from "./ws/index.js";
import { statusFor } from "./utils/errors.js";
import devicesRouter from "./routes/devices.js";
import controllersRouter from "./routes/controllers.js";
import rulesRouter from "./routes/rules.js";
import mqttRouter from "./routes/mqtt.js";
import eventsRouter from "./routes/events.js";
import dashboardsRouter from "./routes/dashboards.js";
import { createSqlitePersistence } from "./persistence/sqlite.js";
import { setPersistence } from "./persistence/index.js";

export function createApp(config, push, phones) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    const origin = req.headers.origin;
    if (!originAllowed(origin, req.headers.host, config.allowedOrigins)) {
      return res.status(403).json({ error: "Origin is not allowed" });
    }
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    }
    if (req.method === "OPTIONS") return res.status(204).end();
    next();
  });
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (req, res) => res.json({ ok: true }));
  app.get("/api/ready", (req, res) => {
    const controllers = getSnapshot().controllers;
    const ready = Object.values(controllers).every(({ status }) => status === "ready" || status === "disabled");
    res.status(ready ? 200 : 503).json({ ok: ready, controllers });
  });
  phones?.register(app);
  app.use("/api", (req, res, next) => {
    const token = extractBearerToken(req.headers.authorization);
    req.phone = phones?.authenticate(req);
    if (!tokenMatches(token, config.apiToken) && !req.phone) {
      return res.status(401).json({ error: "Authentication required" });
    }
    next();
  });
  phones?.registerAccess(app);
  if (push) app.use("/api/push", push.router);
  app.use("/api", devicesRouter);
  app.use("/api", controllersRouter);
  app.use("/api", rulesRouter);
  app.use("/api", mqttRouter);
  app.use("/api", eventsRouter);
  app.use("/api", dashboardsRouter);

  const indexPath = path.join(config.frontendDist, "index.html");
  if (existsSync(indexPath)) {
    app.use(express.static(config.frontendDist));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api")) return next();
      res.sendFile(indexPath);
    });
  } else {
    app.get("/", (req, res) =>
      res.status(503).json({ error: "Frontend is not built. Run npm run build in server/." })
    );
  }

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = statusFor(error);
    if (status >= 500 && !error?.expose) {
      // Unexpected server-side failure: keep the stack for diagnosis.
      console.error("[server] request failed:", error);
    } else if (status >= 500) {
      // Known radio/device failure: a one-line warning is enough.
      console.warn(`[server] ${req.method} ${req.originalUrl} -> ${status} ${error.code || ""} ${error.message}`.trim());
    }
    res.status(status).json({
      error: error.message || "Internal server error",
      ...(error?.code ? { code: error.code } : {}),
      ...(error?.hint ? { hint: error.hint } : {}),
    });
  });
  return app;
}

export async function main() {
  const config = await loadConfig();
  configureRulesPath(config.rulesPath);
  const persistence = createSqlitePersistence(config.database);
  setPersistence(persistence);
  configureRulesRepository(persistence.rules);
  configureDevicePersistence({
    saveSnapshot: (snapshot) => persistence.saveSnapshot(snapshot),
    appendEvent: (event) => persistence.appendEvent(event),
  });

  const snapshot = persistence.loadSnapshot();
  if (snapshot) {
    hydrateSnapshot(snapshot);
    console.log("[database] loaded persisted snapshot");
  }
  const migration = await persistence.migrateRulesFromJson(config.rulesPath, readRulesFileForMigration);
  if (migration.imported) {
    console.log(`[database] imported ${migration.imported} rules from ${config.rulesPath}`);
    if (migration.backupPath) console.log(`[database] created rules backup at ${migration.backupPath}`);
  }

  configureProtocols(config);

  const push = createPush(persistence.push);
  const stopPush = onDeviceEvent(push.notify);
  const phones = createPhoneLogin(config.apiToken, persistence.phoneSessions, push);
  const app = createApp(config, push, phones);
  const server = http.createServer(app);
  const wss = attachWebSocket(server, config, phones);
  const stopRules = startRulesEngine();

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => {
      server.off("error", reject);
      console.log(`[server] listening on http://${config.host}:${config.port}`);
      resolve();
    });
  });

  const protocolStartup = startProtocols().catch((error) =>
    console.error("[protocols] unexpected startup failure:", error)
  );

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("[server] shutting down");
    stopRules();
    stopPush();
    push.close();
    await stopProtocols();
    await protocolStartup;
    for (const client of wss.clients) client.terminate();
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => server.close(resolve));
    persistence.close();
    setPersistence(null);
  };

  process.once("SIGINT", () => shutdown().then(() => process.exit(0)));
  process.once("SIGTERM", () => shutdown().then(() => process.exit(0)));
  return { app, server, shutdown };
}

// PM2's fork wrapper imports the entry module and keeps its own argv[1].
const entry = process.env.pm_exec_path || process.argv[1];
const isMain = entry && path.resolve(entry) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error) => {
    console.error("[server] startup failed:", error);
    process.exitCode = 1;
  });
}
