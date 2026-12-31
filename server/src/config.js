import { randomBytes } from "crypto";
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "node:url";

const HEX_16_BYTES = /^[0-9a-f]{32}$/i;
const HEX_8_BYTES = /^[0-9a-f]{16}$/i;

function parseBoolean(value, fallback = false) {
  if (value == null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function parseInteger(value, fallback, { min, max } = {}) {
  if (value == null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || (min != null && parsed < min) || (max != null && parsed > max)) {
    throw new Error(`Invalid numeric configuration value: ${value}`);
  }
  return parsed;
}

function parseHex(value, bytes, name) {
  const normalized = String(value).replace(/^0x/i, "");
  const matcher = bytes === 16 ? HEX_16_BYTES : HEX_8_BYTES;
  if (!matcher.test(normalized)) throw new Error(`${name} must contain exactly ${bytes * 2} hexadecimal characters`);
  return normalized.toLowerCase();
}

async function writeJsonAtomic(filePath, data) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temporaryPath, filePath);
}

function generateSecrets() {
  return {
    zigbeeNetworkKey: randomBytes(16).toString("hex"),
    zigbeeExtendedPanId: randomBytes(8).toString("hex"),
    zwave: {
      S2_AccessControl: randomBytes(16).toString("hex"),
      S2_Authenticated: randomBytes(16).toString("hex"),
      S2_Unauthenticated: randomBytes(16).toString("hex"),
      S0_Legacy: randomBytes(16).toString("hex"),
    },
    zwaveLongRange: {
      S2_AccessControl: randomBytes(16).toString("hex"),
      S2_Authenticated: randomBytes(16).toString("hex"),
    },
  };
}

async function loadOrCreateSecrets(filePath, env) {
  let stored;
  let created = false;
  try {
    stored = JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error(`Cannot load radio secrets from ${filePath}: ${error.message}`);
    stored = generateSecrets();
    created = true;
    console.log(`[config] generated new radio credentials in ${filePath}; back up this file`);
  }

  const generatedMissing = generateSecrets();
  const effective = {
    zigbeeNetworkKey: parseHex(
      env.ZIGBEE_NETWORK_KEY || stored.zigbeeNetworkKey || generatedMissing.zigbeeNetworkKey,
      16,
      "ZIGBEE_NETWORK_KEY"
    ),
    zigbeeExtendedPanId: parseHex(
      env.ZIGBEE_EXTENDED_PAN_ID || stored.zigbeeExtendedPanId || generatedMissing.zigbeeExtendedPanId,
      8,
      "ZIGBEE_EXTENDED_PAN_ID"
    ),
    zwave: {},
    zwaveLongRange: {},
  };
  const classicEnvironmentNames = {
    S2_AccessControl: "ZWAVE_KEY_S2_ACCESS_CONTROL",
    S2_Authenticated: "ZWAVE_KEY_S2_AUTHENTICATED",
    S2_Unauthenticated: "ZWAVE_KEY_S2_UNAUTHENTICATED",
    S0_Legacy: "ZWAVE_KEY_S0_LEGACY",
  };
  const longRangeEnvironmentNames = {
    S2_AccessControl: "ZWAVE_LR_KEY_S2_ACCESS_CONTROL",
    S2_Authenticated: "ZWAVE_LR_KEY_S2_AUTHENTICATED",
  };
  for (const [name, environmentName] of Object.entries(classicEnvironmentNames)) {
    effective.zwave[name] = parseHex(
      env[environmentName] || stored.zwave?.[name] || generatedMissing.zwave[name],
      16,
      environmentName
    );
  }
  for (const [name, environmentName] of Object.entries(longRangeEnvironmentNames)) {
    effective.zwaveLongRange[name] = parseHex(
      env[environmentName] || stored.zwaveLongRange?.[name] || generatedMissing.zwaveLongRange[name],
      16,
      environmentName
    );
  }
  if (created || JSON.stringify(stored) !== JSON.stringify(effective)) await writeJsonAtomic(filePath, effective);
  return effective;
}

export async function loadConfig(env = process.env) {
  const dataDir = path.resolve(env.DATA_DIR || path.join(process.cwd(), "data"));
  const trackUsb = parseBoolean(env.RADIO_USB_TRACKING, ["linux", "win32"].includes(process.platform));
  const secretsPath = path.resolve(env.RADIO_SECRETS_PATH || path.join(dataDir, "radio-secrets.json"));
  const secrets = await loadOrCreateSecrets(secretsPath, env);
  const zigbeeChannel = parseInteger(env.ZIGBEE_CHANNEL, 15, { min: 11, max: 26 });
  const zigbeePanId = parseInteger(env.ZIGBEE_PAN_ID, 0x1a62, { min: 1, max: 0xfffe });
  const databasePath = path.resolve(env.DB_PATH || path.join(dataDir, "cora.db"));
  const mqttClientId = env.MQTT_CLIENT_ID || `cora-${randomBytes(4).toString("hex")}`;
  const mqttSubscriptionList = (env.MQTT_SUBSCRIPTIONS || "")
    .split(",")
    .map((topic) => topic.trim())
    .filter(Boolean)
    .map((topic) => ({ topic, qos: 0 }));

  return {
    port: parseInteger(env.PORT, 4000, { min: 1, max: 65535 }),
    host: env.HOST || "127.0.0.1",
    apiToken: env.API_TOKEN || "",
    allowedOrigins: (env.ALLOWED_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    frontendDist: path.resolve(env.FRONTEND_DIST || fileURLToPath(new URL("../public", import.meta.url))),
    dataDir,
    rulesPath: path.resolve(env.RULES_PATH || path.join(dataDir, "rules.json")),
    secretsPath,
    zigbee: {
      enabled: parseBoolean(env.ZIGBEE_ENABLED, true),
      retryOfflineDevices: parseBoolean(env.ZIGBEE_RETRY_OFFLINE_DEVICES, true),
      port: env.ZIGBEE_ADAPTER_PATH || (process.platform === "win32" ? "COM5" : "/dev/zigbee"),
      usbBinding: trackUsb ? path.join(dataDir, "zigbee-usb.json") : null,
      adapter: env.ZIGBEE_ADAPTER_TYPE || "ember",
      baudRate: parseInteger(env.ZIGBEE_BAUD_RATE, 115200, { min: 1200, max: 1000000 }),
      rtscts: parseBoolean(env.ZIGBEE_RTSCTS, false),
      channel: zigbeeChannel,
      panId: zigbeePanId,
      networkKey: Buffer.from(secrets.zigbeeNetworkKey, "hex"),
      extendedPanId: Buffer.from(secrets.zigbeeExtendedPanId, "hex"),
      databasePath: path.join(dataDir, "zigbee", "database.db"),
      databaseBackupPath: path.join(dataDir, "zigbee", "database.db.backup"),
      coordinatorBackupPath: path.join(dataDir, "zigbee", "coordinator-backup.json"),
    },
    zwave: {
      enabled: parseBoolean(env.ZWAVE_ENABLED, true),
      retryDeadNodes: parseBoolean(env.ZWAVE_RETRY_DEAD_NODES, true),
      port: env.ZWAVE_ADAPTER_PATH || (process.platform === "win32" ? "COM4" : "/dev/zwave"),
      usbBinding: trackUsb ? path.join(dataDir, "zwave-usb.json") : null,
      cacheDir: path.join(dataDir, "zwave"),
      backupPath: path.join(dataDir, "zwave", "controller-backup.nvm"),
      rfRegion: env.ZWAVE_RF_REGION || "",
      preferLongRange: parseBoolean(env.ZWAVE_PREFER_LONG_RANGE, false),
      securityKeys: Object.fromEntries(
        Object.entries(secrets.zwave).map(([name, value]) => [name, Buffer.from(value, "hex")])
      ),
      securityKeysLongRange: Object.fromEntries(
        Object.entries(secrets.zwaveLongRange).map(([name, value]) => [name, Buffer.from(value, "hex")])
      ),
    },
    mqtt: {
      enabled: parseBoolean(env.MQTT_ENABLED, false),
      url: env.MQTT_URL || "mqtt://127.0.0.1:1883",
      username: env.MQTT_USERNAME || "",
      password: env.MQTT_PASSWORD || "",
      clientId: mqttClientId,
      keepalive: parseInteger(env.MQTT_KEEPALIVE, 60, { min: 1, max: 3600 }),
      connectTimeout: parseInteger(env.MQTT_CONNECT_TIMEOUT_MS, 30000, { min: 1000, max: 300000 }),
      reconnectPeriod: parseInteger(env.MQTT_RECONNECT_PERIOD_MS, 2000, { min: 250, max: 60000 }),
      subscriptions: mqttSubscriptionList,
    },
    matter: {
      enabled: parseBoolean(env.MATTER_ENABLED, false),
      mode: env.MATTER_MODE || "sdk",
      bridge: env.MATTER_BRIDGE || "local",
      storageId: env.MATTER_STORAGE_ID || "cora-matter-controller",
      refreshIntervalSeconds: parseInteger(env.MATTER_REFRESH_INTERVAL_SECONDS, 30, { min: 5, max: 600 }),
      seedDevices: [],
    },
    ble: {
      enabled: parseBoolean(env.BLE_ENABLED, false),
      adapter: env.BLE_ADAPTER || "default",
      scanMode: env.BLE_SCAN_MODE || "passive",
      seedDevices: [],
    },
    database: {
      enabled: parseBoolean(env.DB_ENABLED, true),
      path: databasePath,
      eventsEnabled: parseBoolean(env.DB_EVENTS_ENABLED, true),
      maxEvents: parseInteger(env.DB_MAX_EVENTS, 10000, { min: 100, max: 1000000 }),
      migrateRulesFromJson: parseBoolean(env.DB_MIGRATE_RULES, true),
    },
  };
}
