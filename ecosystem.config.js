const path = require("node:path");

module.exports = {
  apps: [{
    name: "cora",
    cwd: path.join(__dirname, "server"),
    script: "src/index.js",
    // One owner for both USB coordinators and the SQLite database.
    exec_mode: "fork",
    instances: 1,
    watch: false,
    autorestart: true,
    restart_delay: 5000,
    kill_timeout: 90000,
    env: { NODE_ENV: "production" },
  }],
};
