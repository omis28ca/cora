import Database from "better-sqlite3";
import { copyFile } from "fs/promises";
import path from "path";
import { mkdir } from "fs/promises";

function now() {
  return Date.now();
}

function toJson(value) {
  return JSON.stringify(value);
}

function fromJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function normalizeRuleRow(row) {
  return fromJson(row.payload, null);
}

export function createSqlitePersistence(config) {
  if (!config?.enabled) {
    return {
      close() {},
      rules: null,
      saveSnapshot() {},
      loadSnapshot() {
        return null;
      },
      appendEvent() {},
      listEvents() {
        return [];
      },
      setDeviceAlias: async () => null,
      removeDeviceAlias: async () => false,
      getDeviceAlias: async () => null,
      listDeviceAliases: async () => [],
      getDashboardLayouts: async () => null,
      saveDashboardLayouts: async () => null,
      migrateRulesFromJson: async () => ({ imported: 0, skipped: true }),
    };
  }

  const db = new Database(config.path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS rules (
      id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS kv (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      type TEXT NOT NULL,
      protocol TEXT,
      device TEXT,
      payload TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS device_aliases (
      device_id TEXT PRIMARY KEY,
      alias TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_events_protocol ON events(protocol);
    CREATE INDEX IF NOT EXISTS idx_events_device ON events(device);
    CREATE INDEX IF NOT EXISTS idx_device_aliases_updated ON device_aliases(updated_at DESC);
  `);

  const statements = {
    listRules: db.prepare("SELECT payload FROM rules ORDER BY updated_at ASC"),
    getRuleById: db.prepare("SELECT payload FROM rules WHERE id = ?"),
    upsertRule: db.prepare(
      "INSERT INTO rules (id, payload, enabled, updated_at) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, enabled=excluded.enabled, updated_at=excluded.updated_at"
    ),
    deleteRule: db.prepare("DELETE FROM rules WHERE id = ?"),
    ruleCount: db.prepare("SELECT COUNT(*) AS count FROM rules"),
    setKv: db.prepare(
      "INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) " +
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at"
    ),
    getKv: db.prepare("SELECT value FROM kv WHERE key = ?"),
    insertEvent: db.prepare(
      "INSERT INTO events (timestamp, type, protocol, device, payload) VALUES (?, ?, ?, ?, ?)"
    ),
    trimEvents: db.prepare(
      "DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY timestamp DESC, id DESC LIMIT ?)"
    ),
    listEvents: db.prepare(`
      SELECT id, timestamp, type, protocol, device, payload FROM events
      WHERE (@protocol IS NULL OR protocol = @protocol)
        AND (@device IS NULL OR device = @device)
        AND (@recoveryOnly = 0 OR type IN ('availability', 'recovery'))
      ORDER BY timestamp DESC, id DESC LIMIT @limit
    `),
    upsertDeviceAlias: db.prepare(
      "INSERT INTO device_aliases (device_id, alias, updated_at) VALUES (?, ?, ?) " +
        "ON CONFLICT(device_id) DO UPDATE SET alias=excluded.alias, updated_at=excluded.updated_at"
    ),
    deleteDeviceAlias: db.prepare("DELETE FROM device_aliases WHERE device_id = ?"),
    getDeviceAlias: db.prepare("SELECT alias FROM device_aliases WHERE device_id = ?"),
    listDeviceAliases: db.prepare("SELECT device_id, alias FROM device_aliases ORDER BY device_id ASC"),
  };

  const saveSnapshotTx = db.transaction((snapshot) => {
    statements.setKv.run("snapshot", toJson(snapshot), now());
  });

  const appendEventTx = db.transaction((event) => {
    statements.insertEvent.run(
      Number(event.timestamp || now()),
      String(event.type || "unknown"),
      event.protocol ? String(event.protocol) : null,
      event.device ? String(event.device) : null,
      toJson(event)
    );
    statements.trimEvents.run(config.maxEvents);
  });

  const rules = {
    async list() {
      return statements.listRules.all().map(normalizeRuleRow).filter(Boolean);
    },

    async create(rule) {
      statements.upsertRule.run(rule.id, toJson(rule), rule.enabled ? 1 : 0, now());
      return rule;
    },

    async update(id, updates) {
      const existing = statements.getRuleById.get(id);
      if (!existing) return null;
      const merged = { ...normalizeRuleRow(existing), ...updates, id };
      statements.upsertRule.run(id, toJson(merged), merged.enabled ? 1 : 0, now());
      return merged;
    },

    async remove(id) {
      const result = statements.deleteRule.run(id);
      return result.changes > 0;
    },

    async count() {
      return statements.ruleCount.get().count;
    },
  };

  async function migrateRulesFromJson(sourcePath, loadRulesFile) {
    if (!config.migrateRulesFromJson || !sourcePath || typeof loadRulesFile !== "function") {
      return { imported: 0, skipped: true };
    }
    const count = await rules.count();
    if (count > 0) return { imported: 0, skipped: true };

    const sourceRules = await loadRulesFile();
    if (!Array.isArray(sourceRules) || sourceRules.length === 0) return { imported: 0, skipped: true };

    for (const rule of sourceRules) {
      statements.upsertRule.run(rule.id, toJson(rule), rule.enabled ? 1 : 0, now());
    }

    const backupPath = `${sourcePath}.backup-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    await mkdir(path.dirname(backupPath), { recursive: true });
    await copyFile(sourcePath, backupPath);
    return { imported: sourceRules.length, backupPath };
  }

  function saveSnapshot(snapshot) {
    saveSnapshotTx(snapshot);
  }

  function loadSnapshot() {
    const row = statements.getKv.get("snapshot");
    if (!row) return null;
    return fromJson(row.value, null);
  }

  function appendEvent(event) {
    if (!config.eventsEnabled) return;
    appendEventTx(event);
  }

  function listEvents({ limit = 100, protocol, device, recoveryOnly = false } = {}) {
    const clampedLimit = Math.max(1, Math.min(Number(limit) || 100, 1000));
    const rows = statements.listEvents.all({
      limit: clampedLimit, protocol: protocol || null, device: device || null, recoveryOnly: Number(recoveryOnly),
    });
    return rows.map((row) => ({
      id: row.id,
      timestamp: row.timestamp,
      type: row.type,
      protocol: row.protocol,
      device: row.device,
      ...fromJson(row.payload, {}),
    }));
  }

  function close() {
    db.close();
  }

  async function setDeviceAlias(deviceId, alias) {
    const normalized = String(alias || "").trim();
    if (!normalized) return null;
    statements.upsertDeviceAlias.run(String(deviceId), normalized, now());
    return normalized;
  }

  async function removeDeviceAlias(deviceId) {
    const result = statements.deleteDeviceAlias.run(String(deviceId));
    return result.changes > 0;
  }

  async function getDeviceAlias(deviceId) {
    const row = statements.getDeviceAlias.get(String(deviceId));
    return row?.alias || null;
  }

  async function listDeviceAliases() {
    return statements.listDeviceAliases.all().map((row) => ({ deviceId: row.device_id, alias: row.alias }));
  }

  async function getDashboardLayouts() {
    const row = statements.getKv.get("dashboard-layouts");
    if (!row) return null;
    return fromJson(row.value, null);
  }

  async function saveDashboardLayouts(layouts) {
    statements.setKv.run("dashboard-layouts", toJson(layouts), now());
    return layouts;
  }

  return {
    close,
    phoneSessions: {
      load: () => fromJson(statements.getKv.get("phone-sessions")?.value, []),
      save: sessions => statements.setKv.run("phone-sessions", toJson(sessions), now()),
    },
    push: {
      load: () => fromJson(statements.getKv.get("web-push")?.value, null),
      save: state => statements.setKv.run("web-push", toJson(state), now()),
    },
    rules,
    saveSnapshot,
    loadSnapshot,
    appendEvent,
    listEvents,
    setDeviceAlias,
    removeDeviceAlias,
    getDeviceAlias,
    listDeviceAliases,
    getDashboardLayouts,
    saveDashboardLayouts,
    migrateRulesFromJson,
  };
}

