import { WebSocketServer } from "ws";
import { originAllowed, tokenMatches } from "../auth.js";
import { getSnapshot, onDeviceEvent } from "../devices/store.js";

export function attachWebSocket(httpServer, config = {}) {
  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws",
    verifyClient: ({ origin, req }, done) => {
      if (!originAllowed(origin, req.headers.host, config.allowedOrigins)) {
        done(false, 403, "Origin is not allowed");
        return;
      }
      const token = new URL(req.url, "http://localhost").searchParams.get("token") || "";
      done(tokenMatches(token, config.apiToken), 401, "Authentication required");
    },
  });

  wss.on("connection", (socket) => {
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
