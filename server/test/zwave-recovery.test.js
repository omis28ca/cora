import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { NodeStatus } from "zwave-js";
import { startDeadNodeRecovery } from "../src/protocols/zwave-recovery.js";

function setup(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const calls = [];
  const makeNode = (id, status, canSleep = false) => ({
    id, status, canSleep, ready: true,
    async ping(discover) {
      calls.push([this.id, discover, Date.now()]);
      return false;
    },
    async refreshValues() { calls.push("read"); },
    async setValue() { calls.push("write"); },
  });
  const node = makeNode(4, NodeStatus.Dead);
  const controller = {
    ownNodeId: 1,
    nodes: new Map([
      [1, makeNode(1, NodeStatus.Dead)],
      [2, makeNode(2, NodeStatus.Asleep, true)],
      [3, makeNode(3, NodeStatus.Alive)],
      [4, node],
      [5, makeNode(5, NodeStatus.Dead, true)],
    ]),
  };
  const recovery = startDeadNodeRecovery(controller, () => controller.busy);
  const stop = recovery.stop;
  t.after(stop);
  async function tick(count = 1) {
    for (let i = 0; i < count; i++) {
      t.mock.timers.tick(15_000);
      await setImmediate();
    }
  }
  return { node, controller, calls, tick, recovery, stop };
}

test("recovery skips busy, sleeping and healthy nodes, refreshes on acknowledgement and stops pinging", async t => {
  const { node, controller, calls, tick } = setup(t);
  controller.busy = true;
  await tick();
  assert.deepEqual(calls, []);
  controller.busy = false;
  await tick();
  const ping = node.ping.bind(node);
  node.ping = async discover => {
    await ping(discover);
    node.status = NodeStatus.Alive;
    return true;
  };
  await tick(25);
  assert.deepEqual(calls, [[4, true, 30000], [4, true, 60000], "read"]);
});

test("failed pings back off up to five minutes and other dead devices get turns", async t => {
  const { controller, node, tick, calls } = setup(t);
  controller.nodes.set(6, { ...node, id: 6 });
  await tick(2);
  controller.nodes.delete(6);
  await tick(49);
  assert.deepEqual(calls.map(([id, , ms]) => [id, ms / 1000]),
    [[4, 15], [6, 30], [4, 45], [4, 105], [4, 225], [4, 465], [4, 765]]);
});

test("manual retry shares the radio lock and resets the next automatic retry", async t => {
  const { recovery, node, controller, tick, calls } = setup(t);
  node.lastSeen = new Date(123);
  const status = () => recovery.status()["zwave:4"];
  assert.equal(status().lastSeen, 123);
  assert.equal(status().nextRetry, 15000);
  assert.equal(recovery.status()["zwave:1"], undefined);
  await assert.rejects(recovery.retryNow("zwave:1"), { status: 404 });
  await assert.rejects(recovery.retryNow("zwave:2"), { status: 409 });
  controller.busy = true;
  await assert.rejects(recovery.retryNow("zwave:4"), { status: 409 });
  controller.busy = false;
  const pending = Promise.withResolvers();
  node.ping = () => pending.promise;
  const result = recovery.retryNow("zwave:4");
  assert.equal(status().checking, true);
  await assert.rejects(recovery.retryNow("zwave:4"), { status: 409 });
  pending.resolve(false);
  assert.deepEqual(await result, { answered: false });
  assert.equal(status().nextRetry, 30000);
  await tick();
  assert.deepEqual(calls, []);
  node.ping = async () => {
    node.status = NodeStatus.Alive;
    return true;
  };
  assert.deepEqual(await recovery.retryNow("zwave:4"), { answered: true });
  assert.equal(status().nextRetry, null);
  assert.equal(status().lastSeen, 15000);
});

test("a pending ping cannot overlap or reschedule after shutdown", async t => {
  const { node, calls, tick, stop } = setup(t);
  const pending = Promise.withResolvers();
  node.ping = () => { calls.push("ping"); return pending.promise; };
  await tick(8);
  stop();
  pending.resolve(true);
  await setImmediate();
  await tick(8);
  assert.deepEqual(calls, ["ping"]);
});
