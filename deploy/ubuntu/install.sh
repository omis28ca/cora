#!/usr/bin/env bash
set -euo pipefail
umask 077
die() { echo "CORA: $*" >&2; exit 1; }
usage() {
  echo "Usage: bash deploy/ubuntu/install.sh [--check | --qr] [--lan-ip ADDRESS] [--zigbee /dev/...] [--zwave /dev/...]"
}
mode=install
lan_ip=
zigbee=
zwave=
while (($#)); do
  case "$1" in
    --check) mode=check ;;
    --qr) mode=qr ;;
    --lan-ip) lan_ip=${2:?Missing LAN address}; shift ;;
    --zigbee|--zwave)
      [[ ${2:-} == /dev/* ]] || die "$1 needs a /dev/ path"
      if [[ $1 == --zigbee ]]; then zigbee=$2; else zwave=$2; fi
      shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage; die "Unknown argument $1" ;;
  esac
  shift
done

cd "$(dirname "$0")/../.."
root=$PWD
[[ -f server/package-lock.json && -f frontend/package-lock.json ]] || die "Missing CORA sources"
[[ -r /etc/os-release ]] && grep -q '^ID=ubuntu$' /etc/os-release || die "Ubuntu required"
account=$(id -un)
tools="$HOME/.local/share/cora"
export PATH="$tools/bin:$PATH"
export PM2_HOME="$HOME/.pm2"
source deploy/ubuntu/https.sh

if [[ $mode == qr ]]; then
  tls_dir="$tools/https"
  [[ -s $tls_dir/lan-ip ]] || die "Run the installer once to configure the certificate download."
  lan_ip=$(<"$tls_dir/lan-ip")
  [[ $lan_ip =~ ^[0-9.]+$ ]] || die "Invalid saved LAN address"
  show_phone_codes
  exit 0
fi

if [[ $mode == check ]]; then
  command -v node >/dev/null && command -v udevadm >/dev/null || die "Check mode needs Node 22.12+ and udevadm"
  echo "HTTPS address and allowed subnet:"
  node deploy/ubuntu/lan.mjs "$lan_ip"
  cd server
  exec node ../deploy/ubuntu/radios.mjs check "$zigbee" "$zwave"
fi

(( EUID != 0 )) || die "Run as the normal Ubuntu account that will own CORA. The installer uses sudo when needed."
[[ -d /run/systemd/system ]] || die "A booted Ubuntu system with systemd is required for PM2 startup"
[[ -w server && -w frontend ]] || die "The deployment account must own the checkout"
[[ $HOME =~ ^/[a-zA-Z0-9_./-]+$ ]] || die "PM2 startup needs a simple absolute home path"
case $(uname -m) in
  x86_64) arch=x64 ;;
  aarch64) arch=arm64 ;;
  *) die "Supported Ubuntu architectures: x86_64 and aarch64" ;;
esac

sudo -v
sudo apt-get update
sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  ca-certificates curl xz-utils build-essential python3 pkg-config libudev-dev udev git openssl qrencode
if ! id -nG "$account" | tr ' ' '\n' | grep -qx dialout; then
  sudo usermod -aG dialout "$account"
fi

# Use a private runtime so Ubuntu's system Node and other applications stay intact.
mkdir -p "$tools"
if [[ ! -x $tools/bin/node || ! -x $tools/bin/npm ]]; then
  tmp=$(mktemp -d)
  trap 'rm -rf -- "$tmp"' EXIT
  (
    cd "$tmp"
    base=https://nodejs.org/dist/latest-v22.x
    curl --retry 3 -fsS "$base/SHASUMS256.txt" -o checksums
    grep -E "  node-v22[.][0-9]+[.][0-9]+-linux-$arch[.]tar[.]xz$" checksums > selected
    archive=$(awk '{print $2}' selected)
    curl --retry 3 -fsS "$base/$archive" -o "$archive"
    sha256sum --check selected
    tar -xJf "$archive" -C "$tools" --strip-components=1
  )
fi
if [[ ! -x $tools/bin/pm2 ]]; then
  npm install --global --prefix "$tools" --no-fund --no-audit pm2@6
fi

# Start with refreshed supplementary groups even before the next login.
runtime_path="$tools/bin:/usr/local/bin:/usr/bin:/bin"
as_owner() {
  sudo -H -u "$account" env PATH="$runtime_path" PM2_HOME="$PM2_HOME" "$@"
}
pm() { as_owner "$tools/bin/pm2" "$@"; }

cd server
udevadm settle --timeout=10
as_owner node ../deploy/ubuntu/radios.mjs check "$zigbee" "$zwave"
cd "$root"

# Refuse to replace a different checkout already managed under this name.
pm ping >/dev/null
pm jlist | node -e '
  const processes = JSON.parse(require("fs").readFileSync(0));
  for (const [name, cwd] of [["cora","/server"],["cora-https","/deploy/ubuntu"]]) {
    const matches = processes.filter(p => p.name === name);
    if (matches.length > 1 || matches.some(p => p.pm2_env.pm_cwd !== process.cwd() + cwd))
      throw Error("Another CORA deployment already uses this PM2 account");
  }
'
prepare_https
npm --prefix frontend ci --include=dev --no-audit --no-fund
npm --prefix frontend run build
(
  cd server
  if [[ -e .env ]]; then
    chmod 600 .env
    mkdir -p "$tools/backups"
    cp -p .env "$tools/backups/env.$(date +%s).$$"
  fi
  as_owner node ../deploy/ubuntu/radios.mjs install "$zigbee" "$zwave"
)
if pm describe cora >/dev/null 2>&1; then pm stop cora; fi
npm --prefix server ci --omit=dev --no-audit --no-fund
pm startOrRestart ecosystem.config.js --only cora --update-env
start_https
pm save
sudo -H env PATH="$runtime_path" "$tools/bin/pm2" startup systemd -u "$account" --hp "$HOME"
systemctl is-enabled --quiet "pm2-$account.service" || die "PM2 boot service was not enabled"
if [[ -t 1 ]]; then
  show_phone_codes
else
  echo "For private sign-in codes run bash deploy/ubuntu/install.sh --qr in a terminal."
fi

cd server
url=$(node -e '
  const env = require("node:util").parseEnv(require("fs").readFileSync(".env","utf8"));
  const host = !env.HOST || env.HOST === "0.0.0.0" ? "127.0.0.1" : env.HOST;
  console.log("http://" + (host.includes(":") ? "[" + host + "]" : host) + ":" + (env.PORT || 4000));
')
echo "Waiting for both radios at $url/api/ready ..."
for ((i=0; i<60; i++)); do
  if curl -fs --max-time 3 "$url/api/ready" | node -e '
    const data = require("fs").readFileSync(0,"utf8");
    if (!data) process.exit(1);
    const { ok, controllers } = JSON.parse(data);
    if (!ok || ["zigbee","zwave"].some(p => controllers[p]?.status !== "ready")) process.exit(1);
  '; then
    echo "CORA ready. Zigbee and Z-Wave connected. PM2 boot enabled."
    echo "Home dashboard: $https_url   API token: see server/.env"
    echo "Manage with: export PATH=\"$tools/bin:\$PATH\" && pm2 status"
    exit 0
  fi
  sleep 2
done
die "Readiness failed. Check $url/api/ready and PATH=$runtime_path $tools/bin/pm2 logs cora"
