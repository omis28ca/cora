# CORA project handoff

## Current state

The intended host is a dedicated Ubuntu server on the home LAN. Windows is the development environment. Start with the [Ubuntu setup and migration instructions](README.md#ubuntu-home-server-with-pm2). One PM2 process named `cora` owns both USB radios. A second process named `cora-https` runs Caddy.

The local build passed the server syntax check, 52 automated tests, the production frontend build and Bash syntax checks for both installer scripts. The local readiness endpoint returned success. Browser checks used simulated devices for Home editing, drag-and-drop and persistence across reloads. The Ubuntu installation, reboot and phone push delivery still need verification on the target hardware.

**Outstanding radio check.** The ZW97 did not answer recovery pings during development. Controller readiness and node availability are separate. Confirm mains power and range when practical, then use **Retry now** and inspect **Events → Recovery and availability only**. Leave the device paired while diagnosing it. Recovery checks do not replay earlier commands.

## Code map

| Area | Where to start |
| --- | --- |
| Home | `frontend/src/views/HomeView.vue`, `frontend/src/components/Home*.vue`, `frontend/src/css/home.css` |
| Categories, device order and commands | `frontend/src/utils/deviceModel.js`, `frontend/src/utils/home.js`, `frontend/src/stores/devices.js` |
| Preferences and live updates | `server/src/routes/devices.js`, `server/src/devices/store.js`, `server/src/persistence/sqlite.js`, `server/src/ws/index.js` |
| USB detection and recovery | `server/src/protocols/usb.js`, `recovery.js`, `zigbee-recovery.js` and `zwave-recovery.js` in the same directory |
| Browser access and push | `server/src/phone-login.js`, `server/src/push.js`, `frontend/src/views/SettingsView.vue`, `frontend/public/push-sw.js` |
| Installation and startup | `deploy/ubuntu/`, `ecosystem.config.js`, `server/.env.example` |

Home saves its six positions and per-category device order in the server snapshot. The separate Dashboard page has its own widget layouts. Preserve device IDs and custom category keys when editing names. Older snapshots without Home preferences use automatic grouping and alphabetical device order.

## Deployment and updates

1. Keep a private backup before migrating or updating. Stop the old instance before copying the complete `server/data/` directory and `server/.env`. Include any configured storage outside that directory. Preserve the existing Ubuntu Caddy data under `~/.local/share/cora/https/` to retain the trusted local CA. Keep keys, tokens, login QR codes and database backups out of Git.
2. Use the same service account and checkout for updates. From the repository root, run `git pull --ff-only`. With Node 22.12+ and udev available, preview detection with `bash deploy/ubuntu/install.sh --check`. Run `bash deploy/ubuntu/install.sh` to install or rebuild. Use the same LAN address and explicit radio options if originally required.
3. Check both services and the controllers using the commands below. Substitute the configured port if necessary.

```bash
export PATH="$HOME/.local/share/cora/bin:$PATH"
pm2 status
systemctl is-enabled "pm2-$(id -un)"
curl -fsS http://127.0.0.1:4000/api/health
curl -fsS http://127.0.0.1:4000/api/ready
pm2 logs cora --lines 50 --nostream
pm2 logs cora-https --lines 50 --nostream
```

## Acceptance checks

- Confirm the expected paired devices, saved names and rules are present. Check both radios again after a planned reboot. If a radio is missing, compare the configured paths with `ls -l /dev/serial/by-id/` and inspect the PM2 logs.
- Follow [phone setup](README.md#home-network-and-push) to verify the certificate and redeem a one-time login QR code. Confirm that Settings shows the new session. Verify revocation using a temporary session while keeping an administrative browser signed in.
- Enable push and send a test on the receiving phone. To verify background delivery, close CORA on that phone and observe the next confirmed offline or online transition. Compare the notification and Events entry. A successful test request alone does not confirm lock-screen delivery.
- With test devices, edit a name and icon, create a category, rearrange categories and move a device between them. Reorder tabs and the longer device list. Verify the order on a second screen and after reload. Check that the active device still has its original controls.

For routine development, see [verification commands](README.md#verification) and the [Home API reference](README.md#home-preferences-and-live-updates).
