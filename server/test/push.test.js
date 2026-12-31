import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createECDH, randomBytes } from "node:crypto";
import { once } from "node:events";
import * as webpush from "web-push";
import { createPush } from "../src/push.js";
import { createSqlitePersistence } from "../src/persistence/sqlite.js";

test("push persists opt-ins and encrypts only radio transitions, removing expired endpoints", async t => {
  const db = createSqlitePersistence({ enabled: true, path: ":memory:" });
  const sent = [];
  const send = async (sub, payload, options) => {
    const details = webpush.generateRequestDetails(sub, payload, options);
    assert.ok(details.headers.Authorization);
    assert.equal(details.body.includes("Patio"), false);
    sent.push(JSON.parse(payload));
  };
  const push = createPush(db.push, send);
  const app = express();
  app.use(express.json(), push.router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); db.close(); });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/test", keys: {
    p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  } };
  const post = (route, body = sub) => fetch(url + route, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await post("subscribe", { ...sub, endpoint: "https://localhost/test" })).status, 400);
  assert.equal((await post("subscribe", { ...sub, keys: {} })).status, 400);
  assert.deepEqual(await (await fetch(url + "key")).json(), { publicKey: db.push.load().keys.publicKey });
  for (const route of ["subscribe", "subscribe", "status"]) assert.deepEqual(await (await post(route)).json(), { enabled: true });
  assert.equal((await post("test")).status, 200);
  await post("unsubscribe");
  assert.equal((await post("test")).status, 404);
  await post("subscribe");
  push.close();
  const restarted = createPush(db.push, send);
  const event = { type: "availability", protocol: "zigbee", name: "Patio", previous: "online", availability: "offline" };
  for (const change of [{ type: "recovery" }, { protocol: "mqtt" }, { availability: "stale" }, { previous: "offline" }, {},
    { protocol: "zwave", previous: "offline", availability: "online" }]) await restarted.notify({ ...event, ...change });
  assert.deepEqual(sent.map(m => m.title), ["CORA · Test notification", "CORA · Zigbee offline", "CORA · Z-Wave back online"]);
  const expired = createPush(db.push, async () => { throw { statusCode: 410 }; });
  await expired.notify(event);
  assert.equal(db.push.load().subscriptions.length, 0);
});
