import assert from "node:assert/strict";
import test from "node:test";
import { renderText, taskContext } from "./host.mjs";

const { PipelineEngine, elapsedForRole } = await import("../mods/herdr-ru-en/pipeline-engine.js");
const { loadPipeline, teamRoles } = await import("../mods/herdr-ru-en/pipelines.js");
const { default: PipelineRun } = await import("../mods/herdr-ru-en/pipeline-run.js");
const { tr } = await import("../mods/herdr-ru-en/language.js");

function session() {
  let time = 0;
  const team = loadPipeline({ mode: "review-only" });
  const transport = {
    launch: role => ({ address: role.stage, turn: 1 }),
    send: () => ({ turn: 2 }),
    inspect: () => ({ status: "working" }),
    interrupt: () => {},
    read: () => "",
  };
  const engine = new PipelineEngine({
    project: { folder: "/app" }, runId: "clock", task: "Check changes", roles: teamRoles(team),
    mode: team.mode, reviewStrategy: team.reviewStrategy,
  }, transport, { now: () => time });
  const answer = (address, value) => {
    const { nonce } = engine.jobs.find(job => job.role.address === address);
    return "HERDRBEGIN-" + nonce + "\n" + JSON.stringify(value) + "\nHERDREND-" + nonce;
  };
  const elapsed = () => engine.roles.map(role => elapsedForRole(role, time));
  return { engine, transport, answer, elapsed, wait(ms) { time += ms; } };
}

test("the overlay starts after mount and redraws every second while Core is busy without dispatching twice", async () => {
  const { engine, transport, wait } = session();
  const panel = new PipelineRun(), cx = taskContext(), timers = new Map();
  let start, notifications = 0, launches = 0;
  cx.timer.after = (_, callback) => { start = () => callback(cx); };
  cx.timer.every = (ms, callback) => timers.set(ms, () => callback(cx));
  cx.notify = () => notifications++;
  panel.init({ config: engine.config, overlay: "test" }, cx);
  const monitor = panel.engine;
  const pending = Promise.withResolvers(), both = Promise.withResolvers();
  transport.launch = async role => {
    if (++launches === 2) both.resolve();
    await pending.promise;
    return { address: role.stage, turn: 1 };
  };
  Object.assign(monitor, { transport, now: engine.now, startedAt: engine.startedAt, onLaunch() {} });
  const labels = () => renderText(panel, cx);
  await Promise.resolve();
  assert.equal(launches, 0);
  assert.equal(monitor.busy, undefined);
  start();
  await both.promise;
  for (let second = 1; second <= 3; second++) {
    wait(1000);
    timers.get(1000)();
    assert.equal(notifications, second);
    assert.equal(labels().filter(label => label === "00:0" + second).length, 3);
    assert.ok(labels().includes(tr("Opening a terminal in Core…")));
  }
  timers.get(2000)();
  assert.equal(launches, 2);
  wait(15000);
  timers.get(1000)();
  assert.ok(labels().includes(tr("No launch confirmation yet.")));
  assert.ok(labels().includes(tr("Working") + " · 0/2"));
  pending.resolve();
  await cx.drain();
  assert.equal(launches, 2);
  assert.ok(!labels().includes(tr("Delayed")));
  transport.inspect = address => ({ status: address === "review-1" ? "working" : "unknown" });
  timers.get(2000)();
  await cx.drain();
  assert.ok(labels().includes(tr("Working") + " · 1/2"));
  assert.ok(labels().includes(tr("No status")));
  wait(16000);
  timers.get(1000)();
  assert.ok(labels().includes(tr("Working") + " · 0/2"));
  assert.ok(labels().includes(tr("No recent update from Core.")));
  monitor.finish("cancelled");
  const before = notifications;
  wait(10000);
  timers.get(1000)();
  assert.equal(notifications, before);
  assert.equal(labels().filter(label => label === "00:34").length, 3);
});

test("the live clock includes startup, blocked time and pending Core reads, then freezes on cancellation", async () => {
  const { engine, transport, elapsed, wait } = session();
  const starting = Promise.withResolvers(), launch = Promise.withResolvers();
  const reading = Promise.withResolvers(), read = Promise.withResolvers();
  transport.launch = async role => {
    starting.resolve();
    await launch.promise;
    return { address: role.stage, turn: 1 };
  };
  const start = engine.tick();
  await starting.promise;
  assert.equal(engine.roles[0].status, "starting");
  wait(1500);
  assert.deepEqual(elapsed(), [1500, 1500]);
  launch.resolve();
  await start;
  transport.inspect = () => ({ status: "blocked" });
  await engine.tick();
  wait(1100);
  assert.deepEqual(elapsed(), [2600, 2600]);
  transport.inspect = () => ({ status: "idle" });
  transport.read = () => { reading.resolve(); return read.promise; };
  const checking = engine.tick();
  await reading.promise;
  wait(2100);
  assert.deepEqual(elapsed(), [4700, 4700]);
  await engine.cancel();
  wait(7000);
  read.resolve("");
  await checking;
  assert.deepEqual(elapsed(), [4700, 4700]);
});

test("a reviewer clock accumulates later phases and excludes waits for peers and the launch queue", async () => {
  const { engine, transport, answer, elapsed, wait } = session();
  wait(800);
  assert.deepEqual(elapsed(), [0, 0]);
  await engine.tick();
  transport.inspect = address => ({ status: address === "review-1" ? "idle" : "working" });
  transport.read = address => answer(address, { findings: [{ title: "Issue", reason: "Impact", location: "file:1" }] });
  wait(500);
  await engine.tick();
  wait(4000);
  assert.deepEqual(elapsed(), [500, 4500]);
  transport.inspect = () => ({ status: "idle" });
  await engine.tick();
  assert.equal(engine.phase, "assess");
  transport.read = address => answer(address, { votes: [{ id: "F1", verdict: "fix", reason: "Verified" }] });
  wait(1000);
  assert.deepEqual(elapsed(), [1500, 5500]);
  await engine.tick();
  assert.equal(engine.phase, "complete");
  wait(5000);
  assert.deepEqual(elapsed(), [1500, 5500]);
});

test("both retry paths exclude time spent in error or queued before a resend", async () => {
  const { engine, transport, elapsed, wait } = session();
  await engine.tick();
  transport.inspect = address => {
    if (address === "review-1") throw Error("offline");
    return { status: "error" };
  };
  wait(500);
  await engine.tick();
  wait(9000);
  assert.deepEqual(elapsed(), [500, 500]);
  for (const role of engine.roles) engine.retry(role.stage);
  wait(1000);
  assert.deepEqual(elapsed(), [1500, 500]);
  transport.inspect = () => ({ status: "working" });
  await engine.tick();
  wait(800);
  assert.deepEqual(elapsed(), [2300, 1300]);
});
