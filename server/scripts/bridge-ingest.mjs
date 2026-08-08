#!/usr/bin/env node

import readline from "node:readline";

const ALLOWED_PROTOCOLS = new Set(["matter", "ble"]);

function printHelp() {
  console.log(`Bridge ingest helper

Usage:
  node scripts/bridge-ingest.mjs [options]

Options:
  --base-url <url>     API base URL (default: http://127.0.0.1:4000)
  --token <token>      API token (default: CORA_API_TOKEN env)
  --protocol <name>    Force protocol for all events (matter|ble)
  --dry-run            Validate and print requests without sending
  --once <json>        Send one event JSON object instead of reading stdin
  --help               Show this help

Input event JSON (NDJSON / one object per line):
  {"protocol":"matter","deviceId":"lamp-1","state":{"on":true},"metadata":{"source":"bridge"}}
  {"protocol":"ble","device":"ble:tag-1","state":{"battery":91}}
`);
}

function parseArgs(argv) {
  const options = {
    baseUrl: process.env.CORA_BASE_URL || "http://127.0.0.1:4000",
    token: process.env.CORA_API_TOKEN || "",
    protocol: "",
    dryRun: false,
    once: "",
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--base-url") options.baseUrl = argv[++i] || options.baseUrl;
    else if (arg === "--token") options.token = argv[++i] || "";
    else if (arg === "--protocol") options.protocol = (argv[++i] || "").toLowerCase();
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--once") options.once = argv[++i] || "";
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (options.protocol && !ALLOWED_PROTOCOLS.has(options.protocol)) {
    throw new Error("--protocol must be 'matter' or 'ble'");
  }

  return options;
}

function normalizeDeviceId(protocol, event) {
  const raw = String(event.deviceId || event.device || "");
  const withoutPrefix = raw.replace(new RegExp(`^${protocol}:`), "").trim();
  if (!withoutPrefix) throw new Error("event.deviceId (or event.device) is required");
  return withoutPrefix;
}

function normalizeEvent(rawEvent, forcedProtocol) {
  const protocol = (forcedProtocol || String(rawEvent.protocol || "").toLowerCase()).trim();
  if (!ALLOWED_PROTOCOLS.has(protocol)) {
    throw new Error("event.protocol must be 'matter' or 'ble'");
  }
  if (!rawEvent.state || typeof rawEvent.state !== "object" || Array.isArray(rawEvent.state)) {
    throw new Error("event.state must be a JSON object");
  }

  return {
    protocol,
    deviceId: normalizeDeviceId(protocol, rawEvent),
    state: rawEvent.state,
    metadata:
      rawEvent.metadata && typeof rawEvent.metadata === "object" && !Array.isArray(rawEvent.metadata)
        ? rawEvent.metadata
        : {},
  };
}

async function pushEvent(baseUrl, token, event, dryRun = false) {
  const endpoint = `${baseUrl.replace(/\/$/, "")}/api/devices/${event.protocol}/${encodeURIComponent(event.deviceId)}/state`;
  const payload = { state: event.state, metadata: event.metadata };

  if (dryRun) {
    console.log(`[dry-run] POST ${endpoint}`);
    console.log(JSON.stringify(payload));
    return { ok: true, status: 0 };
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });

  const body = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${body || response.statusText}`);
  }
  return { ok: true, status: response.status, body };
}

async function processLine(line, options) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return;

  let raw;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    throw new Error(`Invalid JSON line: ${trimmed}`);
  }

  const event = normalizeEvent(raw, options.protocol);
  const result = await pushEvent(options.baseUrl, options.token, event, options.dryRun);
  console.log(`[ok] ${event.protocol}:${event.deviceId} -> status ${result.status}`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  if (options.once) {
    await processLine(options.once, options);
    return;
  }

  if (process.stdin.isTTY) {
    printHelp();
    throw new Error("No input detected. Pipe NDJSON into stdin or use --once.");
  }

  const reader = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of reader) {
    await processLine(line, options);
  }
}

main().catch((error) => {
  console.error(`[bridge-ingest] ${error.message}`);
  process.exitCode = 1;
});


