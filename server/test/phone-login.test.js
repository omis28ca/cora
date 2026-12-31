import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { WebSocket } from "ws";
import { createECDH, randomBytes } from "node:crypto";
import { createPush } from "../src/push.js";
import { createApp } from "../src/index.js";
import { createPhoneLogin } from "../src/phone-login.js";
import { createSqlitePersistence } from "../src/persistence/sqlite.js";
import { attachWebSocket } from "../src/ws/index.js";

test("QR sign-in requires local authorization and one HTTPS redemption, then works for REST and WS", async t => {
  const db = createSqlitePersistence({ enabled: true, path: ":memory:" });
  const config = { apiToken: "test-only-token", frontendDist: "/missing-test" };
  const push = createPush(db.push);
  const phones = createPhoneLogin(config.apiToken, db.phoneSessions, push);
  const app = createApp(config, push, phones);
  const server = http.createServer(app);
  const wss = attachWebSocket(server, config, phones);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    server.close();
    db.close();
  });

  const host = "192.168.1.40:8443";
  const origin = "https://" + host;
  const forward = { host, origin, "x-forwarded-proto": "https" };
  const auth = { authorization: "Bearer " + config.apiToken };
  const base = "http://127.0.0.1:" + server.address().port;
  function request(path, headers, body, method = body ? "POST" : "GET") {
    // Use http.request so Host matches the original LAN address behind Caddy.
    return new Promise((resolve, reject) => {
      const req = http.request(base + path, {
        method, headers: { ...headers, "content-type": "application/json" },
      }, res => {
        let text = "";
        res.on("data", chunk => { text += chunk; });
        res.on("end", () => resolve({ status: res.statusCode, text, headers: res.headers }));
      });
      req.on("error", reject);
      req.end(body && JSON.stringify(body));
    });
  }
  const issue = headers => request("/api/phone/issue", headers, { address: "192.168.1.40" });
  const redeem = (code, headers = forward) => request("/api/phone/redeem", headers, { code });
  const getCode = async () => JSON.parse((await issue(auth)).text).code;
  assert.equal((await issue({})).status, 403);
  assert.equal((await issue({ ...auth, ...forward })).status, 403);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const expired = await getCode();
  t.mock.timers.tick(600001);
  assert.equal((await redeem(expired)).status, 401);
  const first = await getCode();
  const code = await getCode();
  assert.equal((await redeem(first)).status, 401);
  assert.equal((await redeem(code, { host, origin })).status, 401);
  assert.equal((await redeem(code, { ...forward, origin: "https://other.test" })).status, 403);
  const results = await Promise.all([redeem(code), redeem(code)]);
  assert.deepEqual(results.map(r => r.status).sort(), [204, 401]);
  const header = results.find(r => r.status === 204).headers["set-cookie"][0];
  for (const flag of ["__Host-cora=", "Secure", "HttpOnly", "SameSite=Strict", "Max-Age=2592000"]) assert.ok(header.includes(flag));
  const cookie = header.split(";")[0];
  assert.ok(!cookie.includes(config.apiToken));
  assert.equal((await request("/api/devices", { ...forward, cookie })).status, 200);
  assert.equal((await request("/api/devices", { host, cookie })).status, 401);
  assert.equal((await request("/api/devices", { ...forward, cookie, origin: "http://" + host })).status, 401);
  assert.equal((await issue({ cookie })).status, 403);
  const socket = new WebSocket(base.replace("http:", "ws:") + "/ws", { headers: { ...forward, cookie } });
  const [message] = await once(socket, "message");
  assert.equal(JSON.parse(message).type, "snapshot");
  const phone = { ...forward, cookie };
  assert.equal((await request("/api/access", forward)).status, 401);
  assert.equal((await request("/api/access/qr", auth, {})).status, 403);
  const manual = await request("/api/access/session", { ...forward, ...auth }, {});
  const owner = { ...forward, cookie: manual.headers["set-cookie"][0].split(";")[0] };
  const create = async () => JSON.parse((await request("/api/access/qr", phone, { name: "Kitchen tablet" })).text);
  const cancelled = await create();
  assert.equal((await request("/api/access/qr/" + cancelled.key, phone, null, "DELETE")).status, 204);
  assert.equal((await redeem(cancelled.code)).status, 401);
  const invite = await create();
  const tablet = await redeem(invite.code, { ...forward, "user-agent": "iPad Safari" });
  assert.equal(tablet.status, 204);
  const listing = await request("/api/access", phone);
  const { devices } = JSON.parse(listing.text);
  assert.equal(devices.length, 3);
  assert.equal(devices.filter(d => d.current).length, 1);
  assert.equal(devices.find(d => d.name === "Kitchen tablet").client, "iPad · Safari");
  assert.ok(!listing.text.includes(invite.code) && !listing.text.includes(cookie));
  assert.ok(devices.every(d => !("id" in d)));
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/test", keys: {
    p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  } };
  assert.equal((await request("/api/push/subscribe", phone, subscription)).status, 200);
  assert.equal(db.push.load().subscriptions.length, 1);

  const req = { headers: { ...forward, cookie }, socket: { encrypted: true } };
  assert.ok(createPhoneLogin(config.apiToken, db.phoneSessions).authenticate(req));
  assert.ok(!createPhoneLogin("rotated", db.phoneSessions).authenticate(req));
  const unused = await create();
  const target = "/api/access/sessions/" + devices.find(d => d.current).key;
  const closed = once(socket, "close");
  assert.equal((await request(target, owner, null, "DELETE")).status, 204);
  assert.equal((await closed)[0], 1008);
  assert.equal(db.push.load().subscriptions.length, 0);
  assert.equal((await redeem(unused.code)).status, 401);
  assert.ok(!createPhoneLogin(config.apiToken, db.phoneSessions).authenticate(req));
  assert.equal((await request("/api/devices", phone)).status, 401);
  assert.equal((await request("/api/devices", owner)).status, 200);
  t.mock.timers.tick(30 * 86400000);
  assert.equal((await request("/api/devices", owner)).status, 401);
  assert.equal((await request("/api/devices", { ...forward, cookie })).status, 401);
  assert.equal((await request("/api/devices", auth)).status, 200);
});
