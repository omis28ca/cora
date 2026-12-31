# CORA smart home

CORA runs on a dedicated Ubuntu home server. A single Node.js process controls the Zigbee and Z-Wave USB radios, serves the Vue interface, runs automation rules and sends device alerts. The installer uses PM2 for startup and Caddy for HTTPS on the home network.

- [Install or migrate on Ubuntu](#ubuntu-home-server-with-pm2) and [sign in on a phone](#home-network-and-push).
- [Organize Home](#organize-home), [pair devices](#pairing-and-administration) and [enable background alerts](#background-device-alerts).
- [Verify a build](#verification) or review the [project handoff](HANDOFF.md).

CORA uses `zigbee-herdsman`, `zigbee-herdsman-converters` and `zwave-js` directly. Optional integrations include MQTT, the Matter SDK and bridge-fed BLE devices. SQLite stores rules, device snapshots, layouts and events. The server exposes REST and WebSocket APIs. Production runs without Zigbee2MQTT, Z-Wave JS UI or a Vite process.

## Architecture

```text
Zigbee devices -> SONOFF EFR32MG21 (USB)  --\
                                                CORA Node server -> REST/WebSocket -> browser
Z-Wave devices -> SONOFF Z-Wave 800 (USB)  --/          |
MQTT broker  <------------------------------->          +-> rules engine
```

The USB coordinators are single-owner devices. Stop Zigbee2MQTT and Z-Wave JS UI before starting CORA.

## Requirements

- Node.js 22.12+ or 24 for a manual build. The Ubuntu installer supplies Node.js.
- SONOFF Zigbee 3.0 & Thread Dongle Lite (EFR32MG21)
- SONOFF Z-Wave 800 Dongle Plus/PZG23

The EFR32MG21 dongle must run **Zigbee Ember coordinator/NCP firmware**. Thread-only or OpenThread RCP firmware cannot be used by `zigbee-herdsman` as a Zigbee coordinator.

## Ubuntu home server with PM2

### Automated installation

Use a dedicated, non-root Ubuntu account with sudo access on x86-64 or ARM64. Keep this checkout on the server in a permanent location owned by that account. Plug in both dongles and stop any other software using them.

**Moving the existing network?** Stop the old CORA instance and securely copy its complete `server/data/` and `server/.env` before running the installer. Keep a separate backup. Adjust any absolute paths for Ubuntu. This preserves the paired devices, radio keys, SQLite history and USB identities. Skip this step for a new network.

From the project root, run the [Ubuntu installer](deploy/ubuntu/install.sh) as your normal account.

```bash
bash deploy/ubuntu/install.sh
```

The installer installs Ubuntu build dependencies, adds the account to `dialout`, and installs a checksum-verified Node.js 22 distribution with npm and PM2 6 under `~/.local/share/cora`. It builds the dashboard, installs server dependencies from the lockfile and runs one CORA process. It saves the account's PM2 process list and enables the PM2 boot service. The final check requires both radios to report ready. The service remains configured if the readiness check times out.

The installer backs up an existing `server/.env` under `~/.local/share/cora/backups/`, enables both radios, sets `HOST=127.0.0.1` and generates a private API token if missing. Keep the token private. It starts Caddy as a second PM2 process for HTTPS. See [Home network and push](#home-network-and-push) for phone setup.

**USB detection.** The installer respects configured persistent device links and saved USB identities. Without those, it looks for the USB bridges observed on this pair of dongles (Zigbee `10C4:EA60`, Z-Wave `1A86:55D4`). These identifiers are shared with some unrelated serial adapters. If needed, specify the devices explicitly. A missing or ambiguous match stops installation before CORA opens a port.

```bash
ls -l /dev/serial/by-id/
bash deploy/ubuntu/install.sh --zigbee /dev/serial/by-id/REPLACE_ZIGBEE --zwave /dev/serial/by-id/REPLACE_ZWAVE
```

With Node 22.12+ and udev installed, `bash deploy/ubuntu/install.sh --check` shows the selected network and USB devices without changing anything. To manage CORA after installation, run the following as the same account.

```bash
export PATH="$HOME/.local/share/cora/bin:$PATH"
pm2 status
systemctl is-enabled "pm2-$(id -un)"
curl -fsS http://127.0.0.1:4000/api/ready
pm2 logs cora
```

### Manual installation alternative

Install Node.js 22.12+ or 24 and PM2 for the deployment account. Run the following from the project root on Ubuntu. Install dependencies locally on Ubuntu so native modules match Linux.

```bash
ls -l /dev/serial/by-id/
id -nG
npm install -g pm2
npm --prefix server ci
npm --prefix server run build
cp -n server/.env.example server/.env
chmod 600 server/.env
```

If the devices belong to the dialout group and your account lacks access, run `sudo usermod -aG dialout "$USER"` and log out and back in before starting PM2.

Edit `server/.env`. Set both adapter paths to the actual, distinct links listed above. Ubuntu keeps these links stable across USB port changes. If only numbered paths such as `/dev/ttyUSB0` and `/dev/ttyACM0` are available, CORA records unique USB identities after a successful connection and checks them on reconnect. Explicit by-id links take precedence over saved identities.

```dotenv
HOST=127.0.0.1
PORT=4000
ZIGBEE_ADAPTER_PATH=/dev/serial/by-id/REPLACE_WITH_ZIGBEE_LINK
ZWAVE_ADAPTER_PATH=/dev/serial/by-id/REPLACE_WITH_ZWAVE_LINK
ALLOWED_ORIGINS=https://cora.home.arpa
```

Set `API_TOKEN` to a private random value (generate one with `openssl rand -hex 32`) before enabling network access. Run these commands as the service account. The PM2 configuration loads `server/.env` through CORA and runs one fork with automatic restart. Avoid cluster mode or overlapping instances.

```bash
pm2 start ecosystem.config.js
curl -fsS http://127.0.0.1:4000/api/ready
pm2 save
pm2 startup
```

Run the elevated command printed by [PM2 startup](https://pm2.keymetrics.io/docs/usage/startup/) to restore the saved process list on boot. Use `pm2 logs cora` for diagnostics and `pm2 restart cora` after configuration changes. Radio initialization can take time. Check readiness again after both dongles start.

### Home network and push

The automated installer prints an address like `https://192.168.1.40:8443`. Reserve the Ubuntu server's IP in your router. If you have multiple interfaces, select the home address explicitly with `bash deploy/ubuntu/install.sh --lan-ip 192.168.1.40`, substituting your actual address. If it changes, rerun the installer and enable push at the new address.

The installer extracts Caddy from Ubuntu's Universe repository and manages it as `cora-https` in PM2. Rerun the installer to update this private copy. [Caddy](https://caddyserver.com/docs/automatic-https) renews the site certificate automatically. Both listeners accept clients on the selected private IPv4 subnet only. If UFW is active the installer adds scoped rules for TCP 8443 (HTTPS dashboard) and TCP 8084 (public certificate download only). Other firewalls may require the same rules. Keep port 4000 local and avoid router port forwarding. Guest Wi-Fi isolation can block access. For a manual installation, provide your own trusted HTTPS proxy for HTTP and WebSocket traffic.

**Set up each phone or computer once**

The interactive installer prints two QR codes. **Keep the second one private.** It grants full CORA control to the first person who redeems it on the home network. It expires after 10 minutes. Neither code contains the API token or a private key. Once signed in, use **Settings** to add more devices. If no browser is signed in, the following command generates a fresh sign-in code from the project root. This cancels any unused code and leaves signed-in devices connected.

```bash
bash deploy/ubuntu/install.sh --qr
```

1. Join home Wi-Fi and scan **QR 1** to download `CORA-Home-CA.crt`. This first download uses HTTP because your phone does not yet trust the server. **Compare the certificate's SHA-256 fingerprint with the Ubuntu terminal before trusting it.** If they differ, stop. If the phone cannot show the fingerprint, copy `~/CORA-Home-CA.crt` directly from Ubuntu over a trusted channel instead. Never enter credentials on the download page. Trusting this CA lets its private key authorize other sites too. Protect `~/.local/share/cora/https/` and remove trust if the server is compromised or retired.
2. On iPhone or iPad, install the certificate profile, then enable trust under **Settings → General → About → Certificate Trust Settings** ([Apple instructions](https://support.apple.com/en-us/102390)). On Android, search Settings for **Install a certificate**, select **CA certificate** and choose the file. On desktop, use the trusted root store for your browser or OS.
3. Scan **QR 2** in your phone's regular browser to sign in automatically over HTTPS. Stop if you see a certificate warning. Wait for the dashboard to load before adding it to your Home Screen. On [iOS/iPadOS 17.2 and newer](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/#login-cookies), a newly created Home Screen app copies the browser's login cookies. Use **Share → Add to Home Screen**, then launch CORA from the new icon. An existing installation may have separate cookies.
4. In **Settings** or **Events**, choose **Enable push**, allow notifications, then **Send test**. The browser's previous localhost permission does not transfer. Disable old subscriptions before migration to avoid duplicate alerts. The Ubuntu server and phone need internet access to the browser's push service. Alerts can arrive away from home, but opening the dashboard requires access to the home network.

### Manage signed-in devices

Open **Settings** from the Home menu or sidebar over authenticated HTTPS. For a new phone, expand **Need the certificate on a new phone?** on an Ubuntu installation and follow the verification steps above. Enter an optional name such as “Kitchen tablet” and select **Generate login QR code**. Scan it on the new device. Only one code is valid at a time across Settings and the installer. Use **Cancel code** to invalidate a displayed code immediately.

**Signed-in devices** lists browser sessions, including HTTPS sign-ins made with the API token. Each entry shows the device name, browser, sign-in time, last activity and expiration. Last activity is recorded at most once per minute. A physical device using multiple browsers may have several entries. **Revoke access** invalidates the selected session, closes its live connections and removes linked push subscriptions. **Sign out** does the same for the current session. A browser that enabled push before this update should visit Settings to link its subscription.

Every signed-in session has full control, including Settings. Revocation does not rotate the shared API token, revoke other sessions or remove direct API clients. If someone knows the permanent token, change it to prevent them from signing in again.

The sign-in session lasts 30 days on that HTTPS origin. It survives server restarts with SQLite enabled. To sign in again, generate a fresh QR code. Clearing browser site data signs that browser out locally. To invalidate all phone sessions, change `API_TOKEN` in `server/.env` to a new random value and restart CORA. This also affects clients that use the old API token.

## Local Windows development

Check Windows serial-port assignments with:

```powershell
Get-CimInstance Win32_SerialPort | Select-Object DeviceID, Name
```

### Windows USB port tracking

For the first connection, set `ZIGBEE_ADAPTER_PATH` and `ZWAVE_ADAPTER_PATH` in `server/.env` to the actual COM ports. Blank settings default to COM5 for Zigbee and COM4 for Z-Wave on Windows. After each radio connects successfully, CORA saves its USB vendor ID, product ID and serial number in `zigbee-usb.json` or `zwave-usb.json` under `DATA_DIR`.

Each startup and reconnect looks for that identity, even if the COM numbers have swapped. Check `/api/ready` for the current ports. When a registered radio is missing or matches multiple ports, CORA waits and retries. A dongle without a unique serial number at first connection stays on its configured port. Set `RADIO_USB_TRACKING=false` to use fixed ports. On Linux, tracking also covers numbered ttyUSB and ttyACM paths. Explicit by-id links take precedence.

To replace a dongle, stop CORA, back up the data directory, move only the corresponding USB identity file out of that directory, and update the configured port before restarting. Changing the USB binding does not migrate a radio network.

### Windows quick start

Install, build, and start the application from the server directory:

```powershell
Set-Location .\server
if (!(Test-Path .env)) { Copy-Item .env.example .env }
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

For an existing network, restore its data before starting CORA. On a fresh installation CORA generates new radio secrets in the following file.

```text
server/data/radio-secrets.json
```

It contains the Zigbee network key/extended PAN ID and all Z-Wave S0/S2 keys. CORA also stores:

```text
server/data/zigbee/database.db
server/data/zigbee/coordinator-backup.json
server/data/zwave/*
server/data/zwave/controller-backup.nvm
server/data/rules.json
server/data/cora.db
```

Back up the entire `server/data` directory. In particular, losing or changing `radio-secrets.json` can make securely included devices inaccessible. The directory is ignored by Git.

The file includes separate Z-Wave Long Range S2 Access Control and Authenticated keys. When key environment overrides are supplied, CORA writes the **effective** values into this protected backup artifact so restoring the data directory does not silently switch credentials.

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
PUSH_SUBJECT=
RADIO_USB_TRACKING=true

ZIGBEE_ENABLED=true
ZIGBEE_RETRY_OFFLINE_DEVICES=true
ZIGBEE_ADAPTER_PATH=/dev/serial/by-id/REPLACE_WITH_ZIGBEE_LINK
ZIGBEE_ADAPTER_TYPE=ember
ZIGBEE_BAUD_RATE=115200
ZIGBEE_RTSCTS=false
ZIGBEE_CHANNEL=15
ZIGBEE_PAN_ID=6754

ZWAVE_ENABLED=true
ZWAVE_RETRY_DEAD_NODES=true
ZWAVE_ADAPTER_PATH=/dev/serial/by-id/REPLACE_WITH_ZWAVE_LINK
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

Keep `DB_ENABLED=true` for SQLite-backed rules, Home preferences, Dashboard layouts, event history, browser sessions and push subscriptions. On first run, if `DB_MIGRATE_RULES=true`, existing rules from `RULES_PATH` are imported and a timestamped backup of the JSON rules file is written.

Leave `ZWAVE_RF_REGION` blank to keep the controller's current region, or set a `zwave-js` region name such as `Europe`, `USA`, or `USA (Long Range)`. Long Range promotion is disabled unless `ZWAVE_PREFER_LONG_RANGE=true`. The selected region must match the dongle and local radio regulations.

Optional managed-key overrides are supported for restore or secret management (`ZIGBEE_NETWORK_KEY`, `ZIGBEE_EXTENDED_PAN_ID`, `ZWAVE_KEY_S2_ACCESS_CONTROL`, `ZWAVE_KEY_S2_AUTHENTICATED`, `ZWAVE_KEY_S2_UNAUTHENTICATED`, `ZWAVE_KEY_S0_LEGACY`, `ZWAVE_LR_KEY_S2_ACCESS_CONTROL`, `ZWAVE_LR_KEY_S2_AUTHENTICATED`). Values must be hex strings as documented in `server/.env.example`.

## Network security

The host server binds to `127.0.0.1` by default. REST and WebSocket requests enforce same-origin or the explicit `ALLOWED_ORIGINS` allowlist. Set a strong `API_TOKEN` for the LAN/TLS reverse proxy. The dashboard exchanges a manually entered token for a revocable session on supported HTTPS deployments. Local HTTP development uses tab session storage.

```dotenv
HOST=127.0.0.1
API_TOKEN=replace-with-a-long-random-value
ALLOWED_ORIGINS=https://cora.example.internal
```

Do not expose port 4000 directly to the Internet. Terminate HTTPS at an authenticated reverse proxy and keep destructive controller routes behind that protection.

## Web interface

| Page | Path | Purpose |
| --- | --- | --- |
| Home | `/` | Full-screen category controls, device editing, drag-and-drop and recovery. |
| Dashboard | `/dashboard` | Separate widget and area layouts saved through `/api/dashboard-layouts`. |
| Devices | `/devices` | Radio status, paired devices, pairing, interviews, recovery and protocol commands. |
| Rules | `/rules` | Create and edit automations. |
| Events | `/events` | Event history, recovery filters and push controls. |
| Settings | `/settings` | Login QR codes, browser sessions, access revocation and push controls. |

### Organize Home

The Home page derives its categories from device names and reported capabilities, so no extra configuration is required. Selecting a category opens the hub, which exposes the common controls for that device: power, dimming (Zigbee `brightness`, Z-Wave Multilevel Switch) and temperature setpoints (Zigbee `occupied_heating_setpoint`, Z-Wave Thermostat Setpoint). All values update live over the existing WebSocket feed.

Tap **CORA** or the clock for navigation, the full category and device lists, active count, and group power controls. Six categories fit on the orbit. Select another category from the menu to bring it into view. Tap the temperature unit to switch between °F (default) and °C. This preference is local to the browser. Adjustments use the device's native units and step size.

Use descriptive device aliases such as **Pool Heater**, **Pool Light**, **Spa Heater**, **Spa Jets**, and **Spa Light**. Home groups temperature controls and accessory switches by these names. A separate temperature sensor can supply the reading when there is only one sensor in the zone. Heating status is inferred from the target and measured temperatures.

Home settings are shared across connected screens and saved in SQLite. A device keeps its protocol ID when renamed or moved. Its saved name appears in future notifications. Historical events retain their original information.

On Home, select a device and tap the pencil to edit its name, category and icon. Choose **Automatic** for the category or **Use category icon** for the icon to restore either default. Tap **Save** to apply your changes. Moving a device between categories keeps its controls and automation rules intact.

To create a custom category, tap **+ New category** in the device editor, enter a name, choose an icon and tap **Create category**. Save the device to move it. **CORA → Home categories** lets you create, rename or change icons for categories and delete empty ones. Custom categories appear on Home when they have devices. Devices inherit the category icon unless you choose a separate device icon.

To rearrange devices in a category, drag a device tab onto another tab. The **Reorder devices** arrow button beside the pencil opens the full list, including devices in larger groups. Drag a row by its handle or use the up and down arrows. CORA remembers each category’s order and lists new devices after the saved ones. **Reset to alphabetical** clears just that category’s order.

Drag a device icon, name or tab from the center panel onto a category to move just that device. Additional destinations appear during the drag, including empty categories. With a device dropdown, choose the device first and drag its icon. You can also tap the icon to use the editor.

Drag a Home category onto another to swap positions, or onto a dashed empty position on the desktop ring. On phones the grid shows occupied positions in order. You can also focus a category and use Alt + arrow keys. CORA saves the layout across screens. Choose **CORA → Reset category positions** to restore the default arrangement.

Smaller screens show a compact grid. A saved order follows device IDs through renames. Returning devices recover their previous position if their ID is still in that category’s saved list.

## Pairing and administration

Open **Devices** to manage physical radios and paired devices. The USB controller is listed separately from paired Z-Wave devices. For phone and browser access, open **Settings**.

### Recovery and availability

While a dashboard is connected, in-app notifications announce Zigbee and Z-Wave devices going offline and returning online. Overdue Zigbee check-ins are labeled separately. Normal sleep and repeated failed checks do not generate duplicate alerts. On **Events**, select **Recovery and availability only** for a live, filterable history of status changes and completed checks. Each attempt records its source, action, outcome and elapsed time. History uses the existing SQLite event retention settings.

On Home, category badges count offline devices and devices waiting for a check-in or retry. Select an affected device for its last contact, next retry and **Retry now**. Tap the footer count or **CORA → Device recovery** for the full Zigbee and Z-Wave list without leaving Home.

Each paired Zigbee and Z-Wave device shows its last contact in local time and the next eligible recovery check. Times can move when another device or controller operation takes priority. **Retry now** requests a read-only check without replaying commands. Wake battery-powered devices first. Sleeping Z-Wave nodes must wake before the button becomes available. Zigbee end devices can be checked once manually without enabling background polling.

### Background device alerts

On each browser open **Settings** or **Events** and select **Enable push**, allow notifications, then choose **Send test**. Use **Disable push** on the same browser to stop alerts. Use HTTPS when connecting from another device. Localhost and 127.0.0.1 work on the server machine. On iPhone or iPad, add CORA to the Home Screen and open it there first.

The dashboard can be closed. Keep the server running with SQLite enabled and internet access to the browser's push service. CORA sends encrypted notifications for confirmed Zigbee and Z-Wave outages and reconnections. The device name and model may appear on your lock screen. Sleep, missed check-ins and repeated failed retries do not trigger push. Click a notification to open Events. Delivery depends on browser and OS settings. Undelivered messages expire after 15 minutes.

The SQLite database holds private VAPID credentials and subscriptions. Keep backups private. Set `PUSH_SUBJECT` to a contact URI such as `mailto:admin@example.org` for your installation. If the database is replaced, enable push again on each browser.

### Zigbee

1. Confirm the Zigbee controller status is `ready`.
2. Select **Permit join (3 min)**.
3. Reset the device into pairing mode.
4. CORA interviews it, resolves its converter, runs device configuration/reporting, and displays its exposes and state.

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

With `API_TOKEN` set, protected routes accept a bearer token or a valid HTTPS phone session. The installer requests a one-time code with a local, bearer-authenticated POST to `/api/phone/issue`. The phone exchanges it at `/api/phone/redeem` for a Secure, HttpOnly, SameSite=Strict cookie. The QR secret travels in the URL fragment and is removed before the dashboard loads.

Key authenticated endpoints include:

```text
GET    /api/devices
GET    /api/controllers/recovery
POST   /api/controllers/zigbee/devices/:deviceId/retry
POST   /api/controllers/zwave/devices/:nodeId/retry
PUT    /api/devices/:deviceId/alias
PUT    /api/devices/:deviceId/display
POST   /api/home/categories
PUT    /api/home/categories/:key
DELETE /api/home/categories/:key
PUT    /api/home/categories/:key/order
PUT    /api/home/layout
GET    /api/access
GET    /api/access/certificate
POST   /api/access/session
POST   /api/access/qr
DELETE /api/access/qr/:key
DELETE /api/access/sessions/:key
GET    /api/push/key
POST   /api/push/status
POST   /api/push/subscribe
POST   /api/push/unsubscribe
POST   /api/push/test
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

The WebSocket endpoint is `/ws`. When `API_TOKEN` is set, clients can connect with `?token=<API_TOKEN>`. Signed-in phones use their session cookie over WSS.

`GET /api/events` accepts optional `limit` (1-1000), `protocol`, `device` and `recoveryOnly=true` query parameters.

### Home preferences and live updates

`GET /api/devices` and the initial WebSocket snapshot include `controllers`, `devices`, `homeCategories`, `homeLayout` and `deviceOrders`. Use stable device IDs and category keys, including the generated `custom-…` keys. URL-encode IDs in paths. The examples below show JSON request bodies.

| Operation | Request body and behavior |
| --- | --- |
| Edit a device with `PUT /api/devices/:deviceId/display` | `{"alias":"Desk lamp","homeCategory":"lights","homeIcon":"light"}`. Send just `{"homeCategory":"lights"}` to move it. Use `null` to clear an override. |
| Create or update a Home category | `{"label":"Entryway","icon":"door"}`. Names are unique and limited to 32 characters. Renaming keeps the key. Deleting a populated category returns 409. |
| Save category positions | `{"homeLayout":["lights",null,"sensors",null,null,"outlets"]}`. Slots run left to right across the top, middle and bottom pairs. Use `[]` for the default layout. |
| Save device order within a category | `{"ids":["zwave:5","zigbee:0x00158d0001234567"]}`. Send the ordered list of unique device IDs for that category. An empty list restores alphabetical order. |

WebSocket updates include `home-categories`, `home-layout` and `device-order`. A `device-order` message carries `category` and `ids`. Radio updates include `availability` and `recovery` alongside controller, device and state changes.

The `/api/access` routes require authenticated HTTPS. Session creation uses the bearer token. Push POST requests use the browser’s push subscription as the JSON body.

### Matter/BLE bridge ingest helper

When `MATTER_ENABLED=true` or `BLE_ENABLED=true`, you can push external bridge events into CORA via:

```text
POST /api/devices/matter/:deviceId/state
POST /api/devices/ble/:deviceId/state
```

A helper script is included at `server/scripts/bridge-ingest.mjs` to accept NDJSON and forward each event.

Example input file: `server/examples/bridge-events.ndjson`

```powershell
Set-Location .\server
$env:CORA_API_TOKEN = "replace-with-your-token"
$env:CORA_BASE_URL = "http://127.0.0.1:4000"
Get-Content .\examples\bridge-events.ndjson | npm run bridge:ingest
```

One-shot event mode:

```powershell
Set-Location .\server
node .\scripts\bridge-ingest.mjs --dry-run --once '{"protocol":"matter","deviceId":"lamp-1","state":{"on":true}}'
```

Cleanup stale virtual devices (bridge-fed entries that are not SDK-known peers):

```powershell
Set-Location .\server
$env:CORA_API_TOKEN = "replace-with-your-token"
powershell -ExecutionPolicy Bypass -File .\scripts\cleanup-virtual-devices.ps1 -Protocol matter -OlderThanHours 24 -DryRun
```

## Docker on Linux

Docker Desktop on Windows does not map `COM` ports directly into Linux containers without USB/IP forwarding.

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
- Zigbee recovery checks one quiet router at a time every 15 seconds. After 10 minutes without contact, CORA reads a Basic cluster attribute. Two missed checks mark a router offline. Retries back off for 30, 60, 120, 240 and then 300 seconds. When it responds, CORA reads supported power and dimmer values. Battery devices and other end devices are never polled. After 25 hours of silence they show as stale until their next check-in. A failed interview can be retried on contact at most once every five minutes. Set `ZIGBEE_RETRY_OFFLINE_DEVICES=false` to disable this behavior.
- CORA checks for dead Z-Wave nodes every 15 seconds, pinging one eligible device per check. Failed pings back off for 30, 60, 120, 240 and then 300 seconds. Recovery skips sleeping devices and waits during controller operations and interviews. The driver reports a responding node as alive and CORA requests fresh values when ready. Failed commands are never replayed. Set `ZWAVE_RETRY_DEAD_NODES=false` to disable background pings.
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

Run from the repository root with dependencies installed in both packages. The tests use simulated radios and temporary storage. They do not open physical serial ports.

```bash
npm --prefix server run check
npm --prefix server test
npm --prefix frontend run build
bash -n deploy/ubuntu/install.sh
bash -n deploy/ubuntu/https.sh
```

On Ubuntu, use `bash deploy/ubuntu/install.sh --check` before installation. After installation, check PM2 and `/api/ready`, then confirm that the expected paired devices appear. Controller readiness alone does not establish that each device is reachable. See the [handoff](HANDOFF.md) for the full smoke test.
