# Sourced by install.sh. Run Caddy unprivileged under the same PM2 account.
prepare_https() {
  local network
  network=$(node deploy/ubuntu/lan.mjs "$lan_ip")
  read -r lan_ip lan_subnet <<< "$network"
  https_url="https://$lan_ip:8443"
  echo "HTTPS: $https_url (clients on $lan_subnet)"
  http_port=$(node -e '
    const fs = require("node:fs");
    const env = require("node:util").parseEnv(fs.readFileSync(fs.existsSync("server/.env") ? "server/.env" : "server/.env.example", "utf8"));
    const port = Number(env.PORT || 4000);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid unprivileged PORT");
    console.log(port);
  ')
  tls_dir="$tools/https"
  mkdir -p "$tls_dir"
  chmod 700 "$tls_dir"
  # Extract the Ubuntu package without installing a second system-wide service.
  (
    tmp=$(mktemp -d)
    trap 'rm -rf -- "$tmp"' EXIT
    cd "$tmp"
    apt-get download caddy || die "Caddy unavailable. Enable Ubuntu Universe and rerun."
    dpkg-deb -x ./caddy_*.deb package
    install -m 700 package/usr/bin/caddy "$tools/bin/caddy.new"
    mv -f "$tools/bin/caddy.new" "$tools/bin/caddy"
  )
  tls_env=("CORA_LAN_IP=$lan_ip" "CORA_LAN_SUBNET=$lan_subnet" "CORA_HTTP_PORT=$http_port"
           "XDG_DATA_HOME=$tls_dir/data" "XDG_CONFIG_HOME=$tls_dir/config")
  env "${tls_env[@]}" "$tools/bin/caddy" validate --config deploy/ubuntu/Caddyfile
}

start_https() {
  local root_ca="$tls_dir/data/caddy/pki/authorities/local/root.crt"
  local cert="$HOME/CORA-Home-CA.crt" status attempt
  # Never publish an instance with authentication disabled.
  for ((attempt=0; attempt<30; attempt++)); do
    status=$(curl --noproxy '*' -s --max-time 2 -o /dev/null -w '%{http_code}' \
      "http://127.0.0.1:$http_port/api/push/key" || true)
    [[ $status == 401 ]] && break
    sleep 1
  done
  [[ $status == 401 ]] || die "CORA must require an API token before enabling HTTPS."
  as_owner env "${tls_env[@]}" "$tools/bin/pm2" startOrRestart deploy/ubuntu/https.config.js --only cora-https --update-env
  for ((attempt=0; attempt<30; attempt++)); do
    if [[ -s $root_ca ]] && curl --noproxy '*' -fs --max-time 3 --cacert "$root_ca" \
      "$https_url/api/health" | grep -q '"ok":true'; then
      curl --noproxy '*' -fs --max-time 5 --cacert "$root_ca" "$https_url/push-sw.js" -o /dev/null
      install -m 600 "$root_ca" "$cert"
      local public="$tls_dir/data/cora-public"
      mkdir -p "$public"
      openssl x509 -in "$root_ca" -outform DER -out "$public/CORA-Home-CA.crt.new"
      mv -f "$public/CORA-Home-CA.crt.new" "$public/CORA-Home-CA.crt"
      printf '%s\n' "$lan_ip" > "$tls_dir/lan-ip"
      if [[ -x /usr/sbin/ufw ]] && sudo env LC_ALL=C /usr/sbin/ufw status | grep -q '^Status: active'; then
        sudo /usr/sbin/ufw allow proto tcp from "$lan_subnet" to "$lan_ip" port 8443 comment "CORA HTTPS"
        sudo /usr/sbin/ufw allow proto tcp from "$lan_subnet" to "$lan_ip" port 8084 comment "CORA public certificate"
      fi
      echo "Reserve $lan_ip in your router. Allow TCP 8443 and 8084 only from $lan_subnet."
      return
    fi
    sleep 1
  done
  die "HTTPS verification failed. Check PM2 logs for cora-https and port 8443."
}

show_phone_codes() {
  local download="http://$lan_ip:8084/CORA-Home-CA.crt" dashboard="https://$lan_ip:8443"
  local ca="$tls_dir/data/caddy/pki/authorities/local/root.crt"
  # Check the served bytes against the active CA, not just an HTTP status.
  curl --noproxy '*' -fsS --max-time 5 "$download" | cmp -s - <(openssl x509 -in "$ca" -outform DER) ||
    die "Certificate download did not match the local CA. Check cora-https before trusting it."
  curl --noproxy '*' -fsS --max-time 5 --cacert "$ca" "$dashboard/api/health" -o /dev/null ||
    die "The HTTPS dashboard is unavailable. Check PM2 and the server address."
  echo
  echo "1. Join home Wi-Fi and scan to download the CORA public certificate"
  echo "$download"
  qrencode -t ANSIUTF8 -l M -m 4 "$download"
  echo "HTTP download: verify this SHA-256 fingerprint on the phone BEFORE trusting the certificate."
  openssl x509 -in "$ca" -noout -fingerprint -sha256
  echo "If you cannot verify it, transfer ~/CORA-Home-CA.crt over a trusted channel instead."
  echo
  echo "2. After trusting the certificate, scan once to sign in to $dashboard"
  echo "Private sign-in code • expires in 10 minutes • full CORA access for 30 days"
  node server/scripts/phone-login.mjs "$lan_ip" | qrencode -t ANSIUTF8 -l M -m 4
  echo "On iPhone, add CORA to the Home Screen and launch it from there."
  echo "Choose Events → Enable push → Send test. For another phone run bash deploy/ubuntu/install.sh --qr"
}
