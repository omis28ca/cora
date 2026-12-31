import { WebSocketServer } from "ws";
import { originAllowed, tokenMatches } from "../auth.js";
import { getSnapshot, onDeviceEvent } from "../devices/store.js";

export function attachWebSocket(httpServer, config = {}, phones) {
  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws",
    verifyClient: ({ origin, req }, done) => {
      if (!originAllowed(origin, req.headers.host, config.allowedOrigins)) {
        done(false, 403, "Origin is not allowed");
        return;
      }
      const token = new URL(req.url, "http://localhost").searchParams.get("token") || "";
      if (tokenMatches(token, config.apiToken)) return done(true);
      const session = phones?.authenticate(req);
      if (!session) return done(false, 401, "Authentication required");
      req.phoneExpires = session.expires;
      req.phoneKey = session.key;
      done(true);
    },
  });

  wss.on("connection", (socket, req) => {
    if (req.phoneExpires) {
      let timer;
      const check = () => {
        const remaining = req.phoneExpires - Date.now();
        if (remaining <= 0) return socket.close(1008, "Session expired");
        timer = setTimeout(check, Math.min(remaining, 86400000));
      };
      check();
      const unsubscribe = phones.onRevoke(key => {
        if (key === req.phoneKey) socket.close(1008, "Session revoked");
      });
      socket.once("close", () => { clearTimeout(timer); unsubscribe(); });
    }
    socket.send(JSON.stringify({ type: "snapshot", ...getSnapshot() }));
  });

  function broadcast(event) {
    const message = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState === client.OPEN) client.send(message);
    }
  }

  const unsubscribe = onDeviceEvent(broadcast);
  wss.once("close", unsubscribe);

  return wss;
}
