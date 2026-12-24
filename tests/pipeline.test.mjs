import assert from "node:assert/strict";
import test from "node:test";
import { host, renderButtons, renderHandlers, renderText, taskContext } from "./host.mjs";

const { default: Orchestration, openOrchestration } = await import("../mods/herdr-ru-en/orchestration.js");
const { PipelineWindow } = await import("../mods/herdr-ru-en/pipeline-window.js");
const { default: PipelineRun } = await import("../mods/herdr-ru-en/pipeline-run.js");
const { PipelineEngine } = await import("../mods/herdr-ru-en/pipeline-engine.js");
const { tr, selectLanguage, language } = await import("../mods/herdr-ru-en/language.js");
const { loadPipeline, teamRoles, templates } = await import("../mods/herdr-ru-en/pipelines.js");
const { bundledFile, selectFile, contextHistory } = await import("../mods/herdr-ru-en/context-files.js");

const finding = title => ({ location: "src/paging.js:9", title, reason: "breaks search" });
const votes = (...items) => ({ votes: items.map(([id, verdict]) => ({ id, verdict, reason: id + " " + verdict })) });
const checks = (summary, status) => ({ summary, checks: [{ name: "unit", status }] });
const keyOf = prompt => prompt.split("Turn key: ").at(-1);
const answer = (prompt, result) => "HERDRBEGIN-" + keyOf(prompt) + "\n" + JSON.stringify(result) + "\nHERDREND-" + keyOf(prompt);

function session(settings = {}, extra = {}) {
  const team = loadPipeline({ ...templates.find(row => row.id === "consensus").settings, mode: "review-first", ...settings });
  const config = {
    project: { folder: "/app" }, task: "Review change", mode: team.mode,
    reviewStrategy: team.reviewStrategy, roles: teamRoles(team), runId: "test-run", language: "en",
  };
  const calls = [], terminals = {}, stopped = [];
  let time = 10;
  const turn = (address, prompt, initial, validate) => {
    validate();
    calls.push({ address, prompt, initial });
    const previous = terminals[address];
    const turn = (previous?.turn ?? 0) + 1;
    terminals[address] = { turn, prompt, status: "working", text: previous?.text ?? "" };
    return { address, turn };
  };
  const transport = {
    launch: (role, prompt, validate) => turn(role.stage, prompt, true, validate),
    send: (address, prompt, validate) => turn(address, prompt, false, validate),
    inspect: address => terminals[address], read: address => terminals[address].text,
    interrupt: address => stopped.push(address),
  };
  const engine = new PipelineEngine(config, transport, { now: () => time, ...extra });
  const respond = (address, result) => {
    const terminal = terminals[address];
    terminal.text += "\n" + answer(terminal.prompt, result);
    terminal.status = "idle";
  };
  return { engine, calls, transport, terminals, respond, stopped, wait(ms) { time += ms; } };
}

function monitor(engine) {
  const cx = taskContext(), panel = new PipelineRun();
  panel.frame = new PipelineWindow("monitor");
  panel.engine = engine;
  engine.action = (name, key, cx) => panel.action(name, key, cx);
  const buttons = () => renderButtons(panel, cx);
  return { cx, buttons, click: id => buttons().get("run-" + id)({}, cx), text: () => renderText(panel, cx) };
}

test("review-only shows delivery and public updates for the current turn even while the reviewer is busy", async t => {
  const previous = language();
  t.after(() => selectLanguage(previous));
  selectLanguage("ru");
  const { engine, terminals, transport, wait, respond } = session({ mode: "review-only" });
  const { click, text } = monitor(engine);
  await engine.tick();
  assert.ok(text().includes("Передано в Core. Ждём подтверждения от ревьюера."));
  assert.ok(!text().includes(tr("Working")));
  const first = terminals["review-1"], second = terminals["review-2"];
  first.text = "private output\nHERDRUPDATE-" + keyOf(first.prompt) + ' "Смотрю diff"\n';
  second.status = "unknown";
  second.text = first.text;
  const read = transport.read;
  let previews = 0;
  transport.read = (address, lines) => {
    if (lines === 40 && ++previews === 1) throw Error("temporary read failure");
    return read(address);
  };
  await engine.tick();
  assert.ok(text().includes("Клиент работает. Ждём подтверждения от ревьюера."));
  assert.ok(text().includes("Нет статуса клиента. Проверьте терминал."));
  wait(4000);
  await engine.tick();
  assert.ok(text().includes("Задача принята"));
  assert.ok(text().includes("Смотрю diff"));
  assert.doesNotMatch(text().join(" "), /private output|HERDRUPDATE/);
  wait(2000);
  await engine.tick();
  assert.equal(previews, 2);
  first.text += 'HERDRUPDATE-' + keyOf(first.prompt) + ' "Проверяю src/paging.js"\n';
  wait(2000);
  await engine.tick();
  assert.equal(engine.reviewers[0].updates.length, 2);
  assert.equal(engine.reviewers[1].updates, undefined);
  assert.ok(text().includes("Проверяю src/paging.js"));
  first.status = "idle";
  await engine.tick();
  assert.ok(text().includes(tr("Client is idle. No matching reply yet.")));
  assert.ok(!text().includes(tr("Working")));
  first.status = "unknown";
  await engine.tick();
  assert.ok(text().includes(tr("Task acknowledged. No client status.")));
  assert.ok(!text().includes(tr("Working")));
  click("activity-review-1");
  assert.ok(text().includes("Смотрю diff"));
  respond("review-1", { findings: [finding("first issue")], summary: "Проверил поиск" });
  await engine.tick();
  assert.ok(text().includes("Проверил поиск"));
  assert.ok(text().includes("first issue"));
  click("activity-review-1");
  respond("review-2", { findings: [] });
  await engine.tick();
  assert.equal(engine.phase, "assess");
  assert.ok(!text().includes("Задача принята"));
  assert.ok(!text().includes("Проверяю src/paging.js"));
  assert.doesNotMatch(terminals["review-2"].prompt, /Проверил поиск|Проверяю|private output/);
});

test("review only shows votes as they arrive, keeps both rounds and copies one report after human decisions", async () => {
  const { engine, calls, respond } = session({ mode: "review-only" });
  const { cx, buttons, click, text } = monitor(engine);
  assert.deepEqual(engine.roles.map(r => r.stage), ["review-1", "review-2"]);
  await engine.tick();
  respond("review-2", { findings: [finding("shared"), finding("skip me")] });
  await engine.tick();
  assert.equal(calls.length, 2);
  respond("review-1", { findings: ["shared", "resolved", "keep me", "refuted"].map(finding) });
  await engine.tick();
  assert.equal(engine.report.length, 5);
  assert.ok(buttons().has("run-votes"));
  click("votes");
  assert.equal(engine.votesFirst, true);
  assert.ok(!buttons().has("run-accept-F1"));
  assert.ok(!text().includes(tr("Fixes")) && !text().includes(tr("Tests")));
  const first = votes(["F1", "fix"], ["F2", "reject"], ["F3", "fix"], ["F4", "reject"], ["F5", "out"]);
  first.votes[1].reason = "original argument";
  respond("review-1", first);
  await engine.tick();
  assert.ok(text().includes("original argument"));
  respond("review-2", votes(["F1", "fix"], ["F2", "fix"], ["F3", "out"], ["F4", "reject"], ["F5", "fix"]));
  await engine.tick();
  assert.equal(engine.phase, "reconsider");
  assert.ok(text().includes(tr("Reviewers")));
  click("votes");
  assert.ok(!engine.votesFirst);
  assert.ok(calls.slice(-2).every(call => call.prompt.includes("original argument")));
  assert.doesNotMatch(calls.at(-1).prompt, /"assessment"|"shared"|"refuted"/);
  respond("review-1", votes(["F2", "fix"], ["F3", "fix"], ["F5", "unsure"]));
  respond("review-2", votes(["F2", "fix"], ["F3", "reject"], ["F5", "unsure"]));
  await engine.tick();
  assert.deepEqual(engine.decisions.map(row => row.id), ["F3", "F5"]);
  assert.ok(!buttons().has("run-votes"));
  assert.ok(text().includes("F3 out") && text().includes("F3 reject"));
  assert.ok(!buttons().has("run-accept-F2"));
  click("accept-F3");
  assert.ok(!buttons().has("run-continue"));
  click("skip-F5");
  click("continue");
  assert.equal(engine.phase, "complete");
  assert.deepEqual(engine.included.map(row => row.id), ["F1", "F2", "F3"]);
  assert.deepEqual(engine.excluded.map(row => row.id), ["F4", "F5"]);
  assert.ok(text().includes("original argument") && text().includes(tr("Included by you")));
  assert.ok(!buttons().has("run-accept-F3"));
  let report;
  cx.write_to_clipboard = value => { report = value; };
  click("copy");
  assert.equal(report.match(/shared/g).length, 1);
  assert.match(report, /resolved\nsrc\/paging.js:9\nbreaks search/);
  assert.ok(report.includes("keep me") && !report.includes("refuted") && !report.includes("skip me"));
  click("excluded");
  assert.ok(text().includes(tr("Skipped by you")));
  assert.ok(!buttons().has("run-copy"));
  assert.deepEqual(calls.map(c => c.address), ["review-1", "review-2", "review-1", "review-2", "review-1", "review-2"]);
});

test("clean and unanimous reviews finish without any other role or manual decision", async () => {
  for (const verdict of [null, "fix", "extra", "out", "reject"]) {
    const { engine, calls, respond } = session({ mode: "review-only" });
    await engine.tick();
    respond("review-1", { findings: verdict ? [finding("issue")] : [] });
    respond("review-2", { findings: [], summary: "Checked pagination" });
    await engine.tick();
    if (verdict) {
      for (const role of engine.reviewers) respond(role.stage, votes(["F1", verdict]));
      await engine.tick();
    }
    assert.equal(engine.phase, "complete");
    assert.equal(engine.included.length, verdict === "fix" ? 1 : 0);
    assert.equal(calls.length, verdict ? 4 : 2);
    const { text, click } = monitor(engine);
    if (!verdict) assert.ok(text().includes(tr("No findings")));
    click("activity-review-2");
    assert.ok(text().includes("Checked pagination"));
  }
});

test("consensus only escalates unresolved items and sends the chosen subset to the implementer", async () => {
  const { engine, calls, terminals, respond } = session();
  await Promise.all([engine.tick(), engine.tick()]);
  assert.deepEqual(calls.map(x => x.address), ["review-1", "review-2"]);
  respond("review-1", { findings: [finding("confirmed"), finding("disputed"), finding("separate")] });
  await engine.tick();
  assert.equal(calls.length, 2);
  respond("review-2", { findings: [finding("confirmed"), finding("optional"), finding("resolved later")] });
  await engine.tick();
  assert.equal(engine.phase, "assess");
  assert.equal(engine.pending.length, 5);
  assert.equal(calls.filter(row => row.initial).length, 2);
  for (const stage of ["review-1", "review-2"]) {
    for (const id of ["F1", "F2", "F3", "F4", "F5"]) assert.ok(terminals[stage].prompt.includes(id));
  }
  respond("review-1", votes(["F1", "fix"], ["F2", "fix"], ["F3", "out"], ["F4", "extra"], ["F5", "unsure"]));
  respond("review-2", votes(["F1", "fix"], ["F2", "reject"], ["F3", "fix"], ["F4", "extra"], ["F5", "fix"]));
  await engine.tick();
  assert.equal(engine.phase, "reconsider");
  assert.doesNotMatch(terminals["review-1"].prompt, /confirmed"|optional"/);
  assert.match(terminals["review-1"].prompt, /F2 reject/);
  respond("review-1", votes(["F2", "fix"], ["F3", "out"], ["F5", "fix"]));
  respond("review-2", votes(["F2", "reject"], ["F3", "fix"], ["F5", "fix"]));
  await engine.tick();
  assert.equal(engine.phase, "decide");
  assert.deepEqual(engine.decisions.map(row => row.id), ["F2", "F3"]);
  assert.deepEqual(engine.decisions[0].votes.map(row => [row.round, row.verdict]), [[1, "fix"], [2, "reject"]]);
  engine.decide("accept", "F2");
  engine.decide("continue");
  await engine.tick();
  assert.equal(calls.length, 6);
  engine.decide("skip", "F3");
  engine.decide("continue");
  await engine.tick();
  assert.equal(calls.at(-1).address, "lead");
  for (const title of ["confirmed", "disputed", "resolved later"]) assert.ok(terminals.lead.prompt.includes(title));
  assert.doesNotMatch(terminals.lead.prompt, /separate"|optional"/);
  respond("lead", { summary: "fixed paging" });
  await engine.tick();
  assert.match(terminals.test.prompt, /fixed paging/);
  respond("test", checks("checks green", "passed"));
  await engine.tick();
  assert.equal(engine.phase, "complete");
});

test("parallel review admits three at a time, waits for all and does not launch a clean fix", async () => {
  const { engine, calls, respond } = session({ reviewStrategy: "parallel", test: "",
    reviewStages: Array.from({ length: 5 }, () => ({ agent: "codex" })) });
  await engine.tick();
  assert.equal(calls.length, 3);
  engine.paused = true;
  respond("review-1", { findings: [] });
  respond("review-3", { findings: [] });
  await engine.tick();
  assert.equal(calls.length, 3);
  engine.paused = false;
  await engine.tick();
  assert.equal(calls.length, 5);
  for (const n of [2, 4, 5]) respond("review-" + n, { findings: [] });
  await engine.tick();
  assert.equal(engine.phase, "complete");
  assert.equal(engine.lead.status, "skipped");
  assert.equal(calls.length, 5);
});

test("implement-first reuses the lead between sequential reviews and requires approval to fix a failed test", async () => {
  const { engine, calls, respond } = session({ reviewStrategy: "sequential", mode: "implement-first" });
  await engine.tick();
  for (const [address, result] of [
    ["lead", { summary: "added" }], ["review-1", { findings: [finding("issue")] }],
    ["lead", { summary: "fixed" }], ["review-2", { findings: [] }],
    ["test", checks("assertion failed", "failed")],
  ]) {
    assert.equal(calls.at(-1).address, address);
    respond(address, result);
    await engine.tick();
  }
  assert.equal(engine.phase, "decide");
  engine.decide("accept", "T1");
  engine.decide("continue");
  await engine.tick();
  assert.match(calls.at(-1).prompt, /assertion failed/);
  respond("lead", { summary: "attempted" });
  await engine.tick();
  respond("test", checks("still failing", "failed"));
  await engine.tick();
  assert.equal(engine.tester.status, "error");
  assert.equal(calls.filter(row => row.initial).length, 4);
  assert.equal(calls.length, 7);
  engine.retry("test");
  await engine.tick();
  assert.match(calls.at(-1).prompt, /Run the checks again/);
  respond("test", checks("passed", "passed"));
  await engine.tick();
  assert.equal(engine.phase, "complete");
});

test("a blocked required check prevents completion until the tester verifies the entire set", async () => {
  const { engine, calls, respond } = session({ reviewStages: [{ agent: "codex" }] });
  await engine.tick();
  respond("review-1", { findings: [] });
  await engine.tick();
  const unit = { name: "unit", status: "passed" };
  respond("test", { checks: [unit, { name: "integration", status: "blocked", reason: "Missing fixture" }],
    summary: "Unit passed." });
  await engine.tick();
  assert.equal(engine.phase, "test");
  assert.equal(engine.tester.status, "error");
  assert.match(engine.tester.message, /Missing fixture/);
  engine.retry("test");
  await engine.tick();
  assert.equal(calls.at(-1).address, "test");
  assert.equal(calls.at(-1).initial, false);
  assert.match(calls.at(-1).prompt, /Run the checks again/);
  assert.match(calls.at(-1).prompt, /"requiredChecks":\["unit","integration"\]/);
  respond("test", { checks: [unit], summary: "Unit passed." });
  await engine.tick();
  assert.equal(engine.phase, "test");
  assert.equal(engine.tester.status, "error");
  assert.match(engine.tester.message, /integration/);
  engine.retry("test");
  await engine.tick();
  respond("test", { checks: [unit, { name: "integration", status: "passed" }], summary: "Unit and integration passed." });
  await engine.tick();
  assert.equal(engine.phase, "complete");
});

test("incomplete ballots halt only the bad turn and a retry cannot reuse its stale result", async () => {
  const { engine, respond, calls, terminals, wait } = session({ test: "" });
  await engine.tick();
  respond("review-1", { findings: [finding("one"), finding("two")] });
  respond("review-2", { findings: [] });
  await engine.tick();
  respond("review-1", votes(["F1", "out"]));
  respond("review-2", votes(["F1", "out"], ["F2", "reject"]));
  await engine.tick();
  assert.equal(engine.reviewers[0].status, "error");
  engine.retry("review-1");
  await engine.tick();
  terminals["review-1"].status = "idle";
  await engine.tick();
  wait(46000);
  await engine.tick();
  assert.equal(engine.reviewers[0].status, "error");
  engine.retry("review-1");
  await engine.tick();
  respond("review-1", votes(["F1", "out"], ["F2", "reject"]));
  await engine.tick();
  assert.equal(engine.phase, "complete");
  assert.equal(calls.filter(row => row.address === "review-2").length, 2);
});

test("only explicit Codex Persistent turns get a full day to respond in the monitor", async () => {
  const codex = effort => ({ agent: "codex", options: { codex: { model: "gpt-6.3-astra", effort } } });
  const { engine, calls, wait, respond } = session({ test: "", reviewStrategy: "parallel",
    reviewStages: [codex("persistent"), codex("high"), codex("persistent")] });
  await engine.tick();
  const hour = 60 * 60 * 1000;
  wait(hour);
  await engine.tick();
  assert.deepEqual(engine.reviewers.map(role => role.status), ["working", "error", "working"]);
  engine.retry("review-2");
  respond("review-2", { findings: [] });
  await engine.tick();
  wait(23 * hour);
  respond("review-1", { findings: [] });
  await engine.tick();
  assert.deepEqual(engine.reviewers.map(role => role.status), ["done", "done", "working"]);
  wait(1);
  await engine.tick();
  assert.equal(engine.reviewers[2].status, "error");
  engine.retry("review-3");
  respond("review-3", { findings: [] });
  await engine.tick();
  assert.equal(engine.phase, "complete");
  assert.equal(calls.length, 3);
});

test("timeout and lost follow-up acknowledgement resume observation without repeating work", async () => {
  const { engine, calls, respond, wait, terminals, transport } = session({ test: "" });
  await engine.tick();
  terminals["review-1"].status = "blocked";
  wait(1800001);
  await engine.tick();
  assert.deepEqual(engine.reviewers.map(row => row.status), ["blocked", "error"]);
  for (const role of engine.reviewers) terminals[role.stage].status = "working";
  engine.retry("review-2");
  await engine.tick();
  engine.retry("review-1");
  assert.equal(calls.length, 2);
  respond("review-1", { findings: [finding("first")] });
  respond("review-2", { findings: [] });
  const send = transport.send;
  transport.send = (...args) => {
    const reply = send(...args);
    if (args[0] === "review-1") throw Object.assign(Error("connection"), { uncertain: true, address: args[0] });
    return reply;
  };
  await engine.tick();
  assert.equal(engine.reviewers[0].status, "error");
  engine.retry("review-1");
  for (const role of engine.reviewers) respond(role.stage, votes(["F1", "out"]));
  await engine.tick();
  assert.equal(engine.phase, "complete");
  assert.equal(calls.length, 4);
});

test("cancellation stops only active work and prevents all later dispatch", async () => {
  const { engine, calls, stopped, terminals } = session();
  await engine.tick();
  terminals["review-2"].status = "blocked";
  await engine.cancel();
  await engine.tick();
  assert.deepEqual(stopped, ["review-1"]);
  assert.equal(engine.phase, "cancelled");
  assert.equal(calls.length, 2);
});

test("cancellation also interrupts a timed out agent that is still working", async () => {
  const { engine, stopped, wait } = session();
  await engine.tick();
  wait(1800001);
  await engine.tick();
  assert.ok(engine.reviewers.every(role => role.status === "error"));
  await engine.cancel();
  assert.deepEqual(stopped, ["review-1", "review-2"]);
});

test("an uncertain launch recovers by name and a confirmed closure needs an explicit new session", async () => {
  const { engine, calls, transport, respond } = session({ test: "" });
  const launch = transport.launch;
  transport.launch = (...args) => {
    const reply = launch(...args);
    if (calls.length === 1) throw Object.assign(Error("connection"), { uncertain: true, address: reply.address });
    return reply;
  };
  await engine.tick();
  engine.retry("review-1");
  await engine.tick();
  assert.equal(calls.length, 2);
  respond("review-1", { findings: [finding("issue")] });
  respond("review-2", { findings: [] });
  const send = transport.send;
  transport.send = (...args) => {
    if (args[0] === "review-1") throw Object.assign(Error("finished"), { closed: true });
    return send(...args);
  };
  await engine.tick();
  assert.equal(engine.reviewers[0].address, null);
  await engine.tick();
  assert.equal(calls.length, 3);
  engine.retry("review-1");
  await engine.tick();
  assert.equal(calls.at(-1).initial, true);
  assert.match(calls.at(-1).prompt, /Review change/);
  for (const role of engine.reviewers) respond(role.stage, votes(["F1", "out"]));
  await engine.tick();
  assert.equal(engine.phase, "complete");
});

test("revoked project access stops handoffs and a batch vote never includes IDs from the next batch", async () => {
  let allowed = true;
  const { engine, calls, respond } = session({ test: "" }, {
    validate: () => { if (!allowed) throw Error("SSH disabled"); },
  });
  await engine.tick();
  respond("review-1", { findings: Array.from({ length: 9 }, (_, i) => finding("issue " + i)) });
  respond("review-2", { findings: [] });
  allowed = false;
  await engine.tick();
  assert.equal(calls.length, 2);
  assert.ok(engine.reviewers.every(row => row.status === "error" && row.message === "SSH disabled"));
  allowed = true;
  for (const row of engine.reviewers) engine.retry(row.stage);
  await engine.tick();
  assert.doesNotMatch(calls.at(-1).prompt, /"F9"/);
  for (const row of engine.reviewers) respond(row.stage, votes(...Array.from({ length: 8 }, (_, i) => ["F" + (i + 1), "out"])));
  await engine.tick();
  assert.match(calls.at(-1).prompt, /"F9"/);
  for (const row of engine.reviewers) respond(row.stage, votes(["F9", "out"]));
  await engine.tick();
  assert.equal(engine.phase, "complete");
  assert.equal(calls.length, 6);
});

test("the floating editor resizes in place, remembers dimensions and protects input and plan controls", t => {
  const cx = taskContext(), previous = { ...host }, oldWindow = globalThis.window;
  t.after(() => {
    Object.assign(host, previous);
    if (oldWindow === undefined) delete globalThis.window;
    else globalThis.window = oldWindow;
  });
  let overlay, stopped = 0;
  Object.assign(host, { zoom: 1.25, prefs: new Map(), closedOverlays: [],
    spaces: [{ id: "p", active: true, named: true, folder: "/work/project" }],
    openOverlay: spec => { overlay = spec; },
  });
  globalThis.window = { viewport_size: () => ({ width: 1200, height: 900 }) };
  cx.stop_propagation = () => { stopped++; };
  openOrchestration(cx);
  assert.equal(overlay.kind, "window");
  assert.ok(overlay.key);
  assert.equal(overlay.width, undefined);
  assert.equal(overlay.height, undefined);
  const form = new Orchestration();
  form.init({ ...overlay.props, overlay: "editor" }, cx);
  form.task.set_value("Keep this draft");
  form.prScope.set_value("Only pagination");
  const task = form.task;
  const event = (type, id, data = {}) => renderHandlers(form, cx, "on_" + type).get(id)(data, cx);
  const grab = (axis, count = 1) => event("mouse_down", "editor-resize-" + axis,
    { click_count: count, position: { x: 900, y: 830 } });
  const move = (x, y, pressed_button = "left") => event("window_mouse_move", "editor-window",
    { position: { x, y }, pressed_button });
  const drop = () => event("window_mouse_up", "editor-window");
  const size = () => [form.frame.bounds().width, form.frame.bounds().height];
  assert.deepEqual(size(), [700, 650]);
  for (const id of ["orch-workspace", "orch-inputs", "orch-footer", "orch-plan", "orch-pipelines"]) event("mouse_down", id);
  assert.equal(stopped, 5);
  grab("right");
  move(650, 200);
  assert.deepEqual(size(), [500, 650]);
  assert.equal(host.prefs.has(form.frame.key), false);
  drop();
  assert.equal(new PipelineWindow("editor").width, 500);
  assert.equal(new PipelineWindow("monitor").width, 650);
  grab("bottom");
  move(300, 705);
  assert.deepEqual(size(), [500, 550]);
  move(1100, 100, null);
  move(1100, 950);
  assert.deepEqual(size(), [500, 550]);
  grab("corner");
  move(0, 0);
  assert.deepEqual(size(), [420, 400]);
  move(2000, 3000);
  assert.deepEqual(size(), [944, 704]);
  drop();
  assert.deepEqual(host.prefs.get(form.frame.key), { width: 944, height: 704 });
  assert.equal(form.task, task);
  assert.equal(form.task.value(), "Keep this draft");
  assert.equal(form.prScope.value(), "Only pagination");
  renderButtons(form, cx).get("orch-pipelines")({}, cx);
  event("mouse_down", "pipeline-name-row");
  event("mouse_down", "pipeline-list");
  grab("corner", 2);
  assert.deepEqual(size(), [700, 650]);
  event("key_down", "editor-window", { key: "escape" });
  assert.equal(form.library, null);
  assert.deepEqual(host.closedOverlays, []);
  event("key_down", "editor-window", { key: "escape" });
  assert.deepEqual(host.closedOverlays, ["editor"]);
  form.close();
});

test("the editor opens a transient live window and its buttons drive Core through the native panel", async t => {
  const cx = taskContext(), project = { space: "p", machine: "dev", folder: "/work/project" };
  const previous = { ...host };
  t.after(() => Object.assign(host, previous));
  const requests = [];
  let overlay, tick;
  Object.assign(host, {
    prefs: new Map(), commands: [], closedOverlays: [], appHomeDir: process.cwd(),
    spaces: [{ id: "p", machine: "dev", folder: project.folder, named: true, tabs: [] }],
    openOverlay: spec => { overlay = JSON.parse(JSON.stringify(spec)); },
    hc: async args => {
      requests.push(args);
      const state = args[0] === "run" ? { address: "dev/t1" }
        : args[0] === "get" ? { status: { state: "idle" }, turn: 1 }
        : { text: answer(requests[0].at(-1), { findings: [] }) };
      return { code: 0, stdout: JSON.stringify(state) };
    },
  });
  selectFile(project, "codex", bundledFile("herdr-orchestration"), true);
  const form = new Orchestration();
  form.init({ ...project, overlay: "editor" });
  const click = (panel, id) => renderButtons(panel, cx).get(id)({}, cx);
  click(form, "orch-pipelines");
  click(form, "pipeline-quick");
  form.task.set_value("Check paging");
  click(form, "run-orchestration");
  await cx.drain();
  assert.equal(form.error, "");
  assert.equal(overlay.kind, "window");
  assert.equal(overlay.key, undefined);
  assert.equal(overlay.width, undefined);
  assert.equal(overlay.keep, undefined);
  assert.equal(overlay.props.part, "pipelineRun");
  assert.equal(overlay.props.config.context, null);
  assert.deepEqual(host.closedOverlays, ["editor"]);
  form.close();
  const panel = new PipelineRun();
  cx.timer.every = (_, cb) => { tick = () => cb(cx); };
  panel.init({ ...overlay.props, overlay: "run" }, cx);
  await cx.drain();
  assert.equal(requests[0][0], "run");
  assert.ok(requests[0].includes("dev") && requests[0].includes("read-only"));
  assert.match(requests[0].at(-1), /herdr-reviewer/);
  assert.doesNotMatch(requests[0].at(-1), /herdr-orchestration|herdr-developer/);
  assert.deepEqual(contextHistory(project, "codex").map(row => row.stage), ["review-1"]);
  const engine = panel.engine;
  cx.stop_propagation = () => {};
  const handlers = event => renderHandlers(panel, cx, "on_" + event);
  handlers("mouse_down").get("monitor-resize-corner")({ position: { x: 650, y: 500 } }, cx);
  handlers("window_mouse_move").get("monitor-window")({ pressed_button: "left", position: { x: 510, y: 400 } }, cx);
  handlers("window_mouse_up").get("monitor-window")({}, cx);
  assert.deepEqual(host.prefs.get(panel.frame.key), { width: 510, height: 400 });
  assert.equal(panel.engine, engine);
  assert.equal(requests.length, 1);
  click(panel, "run-show-review-1");
  assert.deepEqual(host.commands.at(-1), { command: "terminal.peek", args: { terminal: "dev/t1" } });
  click(panel, "run-pause");
  tick();
  await cx.drain();
  assert.equal(panel.engine.phase, "review");
  click(panel, "run-toggle");
  assert.deepEqual([...renderButtons(panel).keys()], ["run-toggle"]);
  assert.equal(handlers("mouse_down").has("monitor-resize-corner"), false);
  assert.equal(handlers("mouse_down").has("monitor-resize-right"), true);
  click(panel, "run-toggle");
  click(panel, "run-resume");
  await cx.drain();
  assert.equal(panel.engine.phase, "complete");
  click(panel, "run-close");
  panel.close();
  tick();
  await cx.drain();
  assert.deepEqual(requests.map(args => args[0]), ["run", "get", "read"]);
  assert.deepEqual(host.closedOverlays, ["editor", "run"]);
  assert.doesNotMatch(JSON.stringify([...host.prefs]), /HERDRBEGIN|HERDREND/);
});
