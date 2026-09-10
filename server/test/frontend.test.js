import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/index.js";

// Run after npm run build to verify the actual bundled dashboard.
test("backend serves the built dashboard, client routes, assets, and API", {
  skip: !existsSync(new URL("../public/index.html", import.meta.url)) && "Run npm run build to test the bundled dashboard",
}, async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cora-frontend-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = await loadConfig({ DATA_DIR: directory });
  assert.equal(config.frontendDist, fileURLToPath(new URL("../public", import.meta.url)));
  const server = http.createServer(createApp(config));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  const html = await response.text();
  const assetPath = html.match(/src="([^"]+\.js)"/)?.[1];
  assert.ok(assetPath, "dashboard includes its compiled JavaScript");
  const asset = await fetch(new URL(assetPath, base));
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("content-type"), /javascript/);
  const route = await fetch(`${base}/devices`);
  assert.equal(route.status, 200);
  assert.equal(await route.text(), html);
  const health = await fetch(`${base}/api/health`);
  assert.deepEqual(await health.json(), { ok: true });
  assert.equal((await fetch(`${base}/api/nonexistent`)).status, 404);
});
