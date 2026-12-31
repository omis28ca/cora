const path = require("node:path");
const tools = path.join(require("node:os").homedir(), ".local/share/cora");

module.exports = {
  apps: [{
    name: "cora-https",
    cwd: __dirname,
    script: path.join(tools, "bin/caddy"),
    interpreter: "none",
    args: ["run", "--config", "Caddyfile"],
    exec_mode: "fork",
    autorestart: true,
    restart_delay: 5000,
    kill_timeout: 10000,
    env: {
      XDG_DATA_HOME: path.join(tools, "https/data"),
      XDG_CONFIG_HOME: path.join(tools, "https/config"),
      CORA_LAN_IP: process.env.CORA_LAN_IP,
      CORA_LAN_SUBNET: process.env.CORA_LAN_SUBNET,
      CORA_HTTP_PORT: process.env.CORA_HTTP_PORT,
    },
  }],
};
