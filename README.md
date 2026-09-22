# Cora smart home

Cora is a self-contained home automation application. One Node.js process:

- talks directly to Zigbee devices through `zigbee-herdsman` and `zigbee-herdsman-converters`;
- talks directly to Z-Wave devices through `zwave-js`;
- can connect to a local or remote MQTT broker for publish/subscribe integration;
- supports Matter (matter.js SDK controller) and BLE bridge-style adapters;
- persists rules, snapshots, and event history in an embedded SQLite database;
- includes a customizable drag-and-drop dashboard builder with per-area layouts;
- owns pairing, interviews, security keys, persistence, backups, and recovery operations;
- runs the rules engine and REST/WebSocket APIs; and
- serves the prebuilt Vue dashboard.

Zigbee2MQTT, Z-Wave JS UI, and a production Vite process are not required.

## Architecture

```text
Zigbee devices -> SONOFF EFR32MG21 (COM5) --\
                                                Cora Node server -> REST/WebSocket -> browser
Z-Wave devices -> SONOFF Z-Wave 800 (COM4) --/          |
MQTT broker  <------------------------------->          +-> rules engine
```

The USB coordinators are single-owner devices. Stop Zigbee2MQTT and Z-Wave JS UI before starting Cora.

## Requirements

- Node.js 22 or newer
- SONOFF Zigbee 3.0 & Thread Dongle Lite (EFR32MG21), currently expected on `COM5`
- SONOFF Z-Wave 800 Dongle Plus/PZG23, currently expected on `COM4`

The EFR32MG21 dongle must run **Zigbee Ember coordinator/NCP firmware**. Thread-only or OpenThread RCP firmware cannot be used by `zigbee-herdsman` as a Zigbee coordinator.

Check Windows serial-port assignments with:

```powershell
Get-CimInstance Win32_SerialPort | Select-Object DeviceID, Name
```

## Windows quick start

Install, build, and start the application from the server directory:

```powershell
Set-Location C:\Users\omar\src\cora\server
Copy-Item .env.example .env
npm ci
npm run build
npm start
```

Open <http://localhost:4000>.

`npm run build` installs the frontend build dependencies and compiles the Vue dashboard
into `server/public`. The backend serves that directory together with the API and
WebSocket endpoint on port 4000. Rebuild after changing frontend source files.
The built server can run without the `frontend` directory or a Vite process;
include `server/public` when deploying it. `FRONTEND_DIST` can override the asset directory.

For frontend development, `npm run dev` in `frontend` runs Vite on <http://localhost:5173> and proxies `/api` and `/ws` to port 4000.

### Useful npm scripts

Frontend (`frontend/package.json`):

```text
npm run dev      # Vite dev server (5173)
npm run build    # production build to server/public
npm run preview  # preview built frontend
```

Server (`server/package.json`):

```text
npm start        # run server once
npm run build    # install frontend dependencies and build dashboard into public/
npm run dev      # run with Node watch mode
npm test         # node --test
npm run check    # syntax check entrypoint
```

## First launch and persistence

The checked-in defaults create **new networks**, as requested. On first launch Cora atomically creates:

```text
server/data/radio-secrets.json
```

It contains the Zigbee network key/extended PAN ID and all Z-Wave S0/S2 keys. Cora also stores:

```text
server/data/zigbee/database.db
server/data/zigbee/coordinator-backup.json
server/data/zwave/*
server/data/zwave/controller-backup.nvm
server/data/rules.json
server/data/cora.db
```

Back up the entire `server/data` directory. In particular, losing or changing `radio-secrets.json` can make securely included devices inaccessible. The directory is ignored by Git.

The file includes separate Z-Wave Long Range S2 Access Control and Authenticated keys. When key environment overrides are supplied, Cora writes the **effective** values into this protected backup artifact so restoring the data directory does not silently switch credentials.

Common settings in `server/.env` (see `server/.env.example` for the full template):

```dotenv
PORT=4000
HOST=127.0.0.1
DATA_DIR=./data
RULES_PATH=
RADIO_SECRETS_PATH=

FRONTEND_DIST=
ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
API_TOKEN=

ZIGBEE_ENABLED=true
ZIGBEE_ADAPTER_PATH=COM5
ZIGBEE_ADAPTER_TYPE=ember
ZIGBEE_BAUD_RATE=115200
ZIGBEE_RTSCTS=false
ZIGBEE_CHANNEL=15
ZIGBEE_PAN_ID=6754

ZWAVE_ENABLED=true
ZWAVE_ADAPTER_PATH=COM4
ZWAVE_RF_REGION=
ZWAVE_PREFER_LONG_RANGE=false

DB_ENABLED=true
DB_PATH=
DB_EVENTS_ENABLED=true
DB_MAX_EVENTS=10000
DB_MIGRATE_RULES=true

MQTT_ENABLED=false
MQTT_URL=mqtt://127.0.0.1:1883
MQTT_USERNAME=
MQTT_PASSWORD=
MQTT_CLIENT_ID=
MQTT_SUBSCRIPTIONS=

MATTER_ENABLED=false
MATTER_MODE=sdk
MATTER_BRIDGE=local
MATTER_STORAGE_ID=cora-matter-controller
MATTER_REFRESH_INTERVAL_SECONDS=30

BLE_ENABLED=false
BLE_ADAPTER=default
BLE_SCAN_MODE=passive
```

When `DB_ENABLED=true`, Cora uses SQLite for rules, persisted device snapshots, and event history. On first run, if `DB_MIGRATE_RULES=true`, existing rules from `RULES_PATH` are imported and a timestamped backup of the JSON rules file is written.

Leave `ZWAVE_RF_REGION` blank to keep the controller's current region, or set a `zwave-js` region name such as `Europe`, `USA`, or `USA (Long Range)`. Long Range promotion is disabled unless `ZWAVE_PREFER_LONG_RANGE=true`. The selected region must match the dongle and local radio regulations.

Optional managed-key overrides are supported for restore or secret management (`ZIGBEE_NETWORK_KEY`, `ZIGBEE_EXTENDED_PAN_ID`, `ZWAVE_KEY_S2_ACCESS_CONTROL`, `ZWAVE_KEY_S2_AUTHENTICATED`, `ZWAVE_KEY_S2_UNAUTHENTICATED`, `ZWAVE_KEY_S0_LEGACY`, `ZWAVE_LR_KEY_S2_ACCESS_CONTROL`, `ZWAVE_LR_KEY_S2_AUTHENTICATED`). Values must be hex strings as documented in `server/.env.example`.

## Network security

The host server binds to `127.0.0.1` by default. REST and WebSocket requests enforce same-origin or the explicit `ALLOWED_ORIGINS` allowlist. To expose Cora through a LAN/TLS reverse proxy, set a strong `API_TOKEN`; the browser prompts once and retains it only in session storage:

```dotenv
HOST=0.0.0.0
API_TOKEN=replace-with-a-long-random-value
ALLOWED_ORIGINS=https://cora.example.internal
```

Do not expose port 4000 directly to the Internet. Terminate HTTPS at an authenticated reverse proxy and keep destructive controller routes behind that protection.

## Web interface

| Page | Path | Purpose |
| --- | --- | --- |
| Home | `/` | Wall-panel landing page: devices are auto-grouped into categories (Pool & Spa, Lights, Climate, Outlets, Fan, TVs, Solar, Locks, Sensors) that orbit a central control hub for the selected category. Rendered full-screen — the top bar and side menu are hidden (route meta `immersive`), so it suits a 7" touch panel; the other pages stay reachable from the launcher button beside the clock. |
| Dashboard | `/dashboard` | Customisable widget/area layout persisted through `/api/dashboard-layouts`. |
| Devices | `/devices` | Pairing, interviews, raw protocol state, and low-level commands. |
| Rules | `/rules` | Rule authoring. |
| Events | `/events` | Recent bridge/radio events. |

The Home page derives its categories from device names and reported capabilities, so no extra configuration is required. Selecting a category opens the hub, which exposes the common controls for that device: power, dimming (Zigbee `brightness`, Z-Wave Multilevel Switch) and temperature setpoints (Zigbee `occupied_heating_setpoint`, Z-Wave Thermostat Setpoint). All values update live over the existing WebSocket feed.

## Pairing and administration

Open **Devices** in the Cora dashboard.

### Zigbee

1. Confirm the Zigbee controller status is `ready`.
2. Select **Permit join (3 min)**.
3. Reset the device into pairing mode.
4. Cora interviews it, resolves its converter, runs device configuration/reporting, and displays its exposes and state.

The same page supports re-interview, remove, commands, and coordinator backup. Converter configuration versions are persisted and reapplied after an interrupted or updated interview.

### Z-Wave

1. Confirm the Z-Wave controller status is `ready`.
2. Select **Include** and put the device into inclusion mode.
3. Approve requested S2 security classes.
4. Compare the displayed DSK and enter the five-digit PIN printed on the device when requested.

The page also supports exclusion, cancellation, re-interview, route rebuilding, native writable values, and NVM backup. Inclusion prompts expire after two minutes. NVM restore is deliberately available only through the guarded API and requires `{"confirm":"RESTORE"}`.

### Matter

1. Set `MATTER_ENABLED=true` and keep `MATTER_MODE=sdk`.
2. Open **Devices** and use **Commission**.
3. Enter a Matter manual/pairing code from the device.
4. Use **Discover** or **Refresh** to load known peers.

Matter support uses `@matter/main` as controller runtime and stores controller state under the configured `MATTER_STORAGE_ID`.

Matter command payloads support either convenience fields (`{"on":true}`, `{"level":128,"transitionTime":5}`) or an explicit behavior command shape:

```json
{
  "payload": {
    "endpoint": 1,
    "behavior": "onOff",
    "command": "toggle",
    "input": {}
  }
}
```

## Device identities and rules

Zigbee devices use their stable IEEE address:

```text
zigbee:0x00158d0001234567
```

Z-Wave devices use their node ID within the current network:

```text
zwave:5
```

Z-Wave values retain structured `ValueID` fields (`commandClass`, `endpoint`, `property`, and optional `propertyKey`). They are no longer represented as MQTT topics.

MQTT messages are represented as devices keyed by topic:

```text
mqtt:home/livingroom/temperature
```

The latest payload is stored under `state.payload`; JSON payloads are parsed automatically when possible.

Example Zigbee rule:

```json
{
  "name": "Turn on hallway light at motion",
  "enabled": true,
  "trigger": {
    "protocol": "zigbee",
    "device": "zigbee:0x00158d0001111111",
    "path": "occupancy",
    "operator": "==",
    "value": true
  },
  "actions": [
    {
      "protocol": "zigbee",
      "device": "zigbee:0x00158d0002222222",
      "payload": { "state": "ON" }
    }
  ]
}
```

The rule editor selects paired devices and native writable Z-Wave values, so users normally do not need to author structured IDs manually. Rule files are validated and written atomically. Actions are awaited and driver failures are logged.

Rule evaluation is edge-triggered: comparisons fire only when a condition transitions from false to true (and `changed` fires when values differ from the previous event), which avoids repeated actions on duplicate reports.

## Controller API

Public status endpoints:

```text
GET /api/health   # process liveness only
GET /api/ready    # readiness; 200 only when enabled controllers are ready
```

All other `/api/*` routes are protected by bearer auth when `API_TOKEN` is set.

Key authenticated endpoints include:

```text
GET    /api/devices
PUT    /api/devices/:deviceId/alias
GET    /api/dashboard-layouts
PUT    /api/dashboard-layouts
GET    /api/events
POST   /api/devices/zigbee/:deviceId/command
POST   /api/devices/zwave/:nodeId/value
POST   /api/devices/matter/:deviceId/command
POST   /api/devices/ble/:deviceId/command
POST   /api/devices/matter/:deviceId/state
POST   /api/devices/ble/:deviceId/state
GET    /api/mqtt/subscriptions
POST   /api/mqtt/publish
POST   /api/mqtt/subscribe
POST   /api/mqtt/unsubscribe
POST   /api/controllers/zigbee/permit-join
POST   /api/controllers/zigbee/devices/:deviceId/interview
DELETE /api/controllers/zigbee/devices/:deviceId
POST   /api/controllers/zigbee/backup
POST   /api/controllers/zwave/include
POST   /api/controllers/zwave/exclude
POST   /api/controllers/zwave/stop
POST   /api/controllers/zwave/inclusion/respond
POST   /api/controllers/zwave/devices/:nodeId/interview
POST   /api/controllers/zwave/devices/:nodeId/rebuild-routes
DELETE /api/controllers/zwave/devices/:nodeId/failed
POST   /api/controllers/zwave/backup
POST   /api/controllers/zwave/restore
GET    /api/controllers/matter/nodes
POST   /api/controllers/matter/discover
POST   /api/controllers/matter/commission
DELETE /api/controllers/matter/devices/:deviceId
POST   /api/controllers/matter/cleanup-virtual
POST   /api/controllers/ble/cleanup-virtual
GET    /api/rules
POST   /api/rules
PUT    /api/rules/:id
DELETE /api/rules/:id
```

The WebSocket endpoint is `/ws`. When `API_TOKEN` is set, connect with `?token=<API_TOKEN>`.

`GET /api/events` accepts optional `limit` (1-1000), `protocol`, and `device` query parameters.

### Matter/BLE bridge ingest helper

When `MATTER_ENABLED=true` or `BLE_ENABLED=true`, you can push external bridge events into Cora via:

```text
POST /api/devices/matter/:deviceId/state
POST /api/devices/ble/:deviceId/state
```

A helper script is included at `server/scripts/bridge-ingest.mjs` to accept NDJSON and forward each event.

Example input file: `server/examples/bridge-events.ndjson`

```powershell
Set-Location C:\Users\omar\src\cora\server
$env:CORA_API_TOKEN = "replace-with-your-token"
$env:CORA_BASE_URL = "http://127.0.0.1:4000"
Get-Content .\examples\bridge-events.ndjson | npm run bridge:ingest
```

One-shot event mode:

```powershell
Set-Location C:\Users\omar\src\cora\server
node .\scripts\bridge-ingest.mjs --dry-run --once '{"protocol":"matter","deviceId":"lamp-1","state":{"on":true}}'
```

Cleanup stale virtual devices (bridge-fed entries that are not SDK-known peers):

```powershell
Set-Location C:\Users\omar\src\cora\server
$env:CORA_API_TOKEN = "replace-with-your-token"
powershell -ExecutionPolicy Bypass -File .\scripts\cleanup-virtual-devices.ps1 -Protocol matter -OlderThanHours 24 -DryRun
```

On connect, Cora sends a full snapshot (`type: "snapshot"`) and then incremental events with `type` values such as `controller`, `device-added`, `device`, `state`, `value-removed`, and `device-removed`.

## Docker on Linux

Docker Desktop on Windows does not map `COM` ports directly into Linux containers without USB/IP forwarding. Running Node directly on Windows is the simplest setup for `COM5` and `COM4`.

On a Linux host, use stable `/dev/serial/by-id/...` paths in a root `.env`:

```dotenv
ZIGBEE_DEVICE=/dev/serial/by-id/usb-your-zigbee-stick
ZWAVE_DEVICE=/dev/serial/by-id/usb-your-zwave-stick
ZWAVE_RF_REGION=Europe
```

Then run the one service:

```powershell
docker compose up --build -d app
```

Compose persists all keys, radio databases, rules, and backups in the `cora-data` volume.
The published port is bound to host loopback (`127.0.0.1:4000`) by default. The Compose service listens on `HOST=0.0.0.0` in-container, and defaults `ALLOWED_ORIGINS` to `http://localhost:4000,http://127.0.0.1:4000`. Set `API_TOKEN` and an HTTPS origin before changing host exposure. Compose health checks call `/api/ready`; `/api/health` remains process-only liveness.

## Runtime behavior notes

- Protocol startup is independent (`Promise.allSettled`): one radio can fail while the server and other radio continue running.
- Zigbee and Z-Wave adapters attempt automatic reconnect with exponential backoff after disconnect/error.
- Z-Wave controller operations are serialized; concurrent include/exclude/backup/restore/rebuild operations are rejected while one is active (HTTP 409).
- Device command failures are reported as HTTP errors with a `code` and `hint` instead of a generic 500, and are logged as a single warning line. Z-Wave examples:

  | Condition | Status | `code` |
  | --- | --- | --- |
  | Node did not acknowledge / controller dropped or rejected the frame | 502 | `ZW0202`, `ZW0203`, `ZW0204`, `ZW0216` |
  | Controller or node timeout, expired message | 504 | `ZW0200`, `ZW0201`, `ZW0215` |
  | Radio jammed by interference | 503 | `ZW0205` |
  | Node already marked dead | 502 | `ZW_NODE_DEAD` |
  | Value unsupported/out of range for the device | 400 | `ZW_SET_*` |
  | Unknown node or endpoint | 404 | `ZW0211`, `ZW0212` |

  `ZW0204` ("the node did not acknowledge the command") is a delivery failure, not a bug: the device is unpowered, out of range, or its routes are stale. Confirm power, then use **Rebuild routes** or re-interview the node from the Devices page.

## Verification

The backend tests use fake coordinators and do not open the physical COM ports:

```powershell
Set-Location C:\Users\omar\src\cora\server
npm test
npm audit
```

Build validation:

```powershell
Set-Location C:\Users\omar\src\cora\frontend
npm run build
npm audit
```

Physical-radio verification still requires the actual coordinators: start Cora, confirm both controller statuses become `ready`, create backups, and then include one mains-powered test device on each network.
