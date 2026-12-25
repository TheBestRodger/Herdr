import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { host, renderButtons, renderText, taskContext } from "./host.mjs";
import { readSubagentLog, readSubagents } from "../mods/herdr-ru-en/node-helper.cjs";

const { attachImplicitSubagents } = await import("../mods/herdr-ru-en/subagents.js");
const { default: Agents } = await import("../mods/herdr-ru-en/agents.js");
const { default: SubagentView } = await import("../mods/herdr-ru-en/subagent-view.js");
const { selectLanguage } = await import("../mods/herdr-ru-en/language.js");

function setup(t) {
  const saved = { ...host };
  const parent = realpathSync(tmpdir());
  const root = mkdtempSync(join(parent, "herdr-subagents-"));
  const folder = join(root, "Project Alpha");
  mkdirSync(folder);
  const dirs = { codex: join(root, "codex"), agy: join(root, "agy") };
  mkdirSync(dirs.codex);
  mkdirSync(dirs.agy);
  const overlays = [];
  const space = { id: "s1", name: "Project Alpha", named: true, active: true, folder, tabs: [{ id: "tab1", named: true, active: true, name: "Codex" }] };
  Object.assign(host, {
    space, spaces: [space], agentList: [], terminalsList: [], panes: [], commands: [], calls: [],
    prefs: new Map(), closedOverlays: [], appHomeDir: root, homeDir: parent, props: null,
    windowInfo: { platform: process.platform === "win32" ? "windows" : "linux", visible: true },
    colors: { popover: "#111", background: "#000", chrome: "#111", surface: "#222", raised: "#222", hover: "#333", selected: "#333", border: "#444", input: "#555", foreground: "#fff", muted: "#aaa", dim: "#888", accent: "#58f", working: "#58f", blocked: "#f80", done: "#4c4", idle: "#888" },
    openOverlay: spec => { overlays.push(spec); return "ov-" + overlays.length; },
  });
  t.after(() => {
    for (const key of Object.keys(host)) if (!(key in saved)) delete host[key];
    Object.assign(host, saved);
    assert.equal(dirname(realpathSync(root)), parent);
    rmSync(root, { force: true, recursive: true });
  });
  return { root, folder, dirs, space, overlays };
}

test("readSubagents and readSubagentLog read live Codex subagents, nested children, statuses and logs", t => {
  const { dirs, folder } = setup(t);
  const locks = join(dirs.codex, "thread-writer-locks");
  mkdirSync(locks);
  const rootId = randomUUID();
  const workingId = randomUUID();
  const idleId = randomUUID();
  const nestedBlockedId = randomUUID();
  const closedId = randomUUID();
  const rolloutWorking = join(dirs.codex, "working.jsonl");
  const rolloutIdle = join(dirs.codex, "idle.jsonl");
  const rolloutBlocked = join(dirs.codex, "blocked.jsonl");

  writeFileSync(rolloutWorking, [
    JSON.stringify({ timestamp: "2026-12-25T19:00:00Z", type: "response_item", payload: { type: "agent_message", author: "/root", recipient: "/root/a1", content: [{ text: "Inspect auth module" }] } }),
    JSON.stringify({ timestamp: "2026-12-25T19:00:02Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ text: "Reading src/auth.js" }] } }),
    JSON.stringify({ timestamp: "2026-12-25T19:00:03Z", type: "response_item", payload: { type: "custom_tool_call", name: "exec", input: "git status" } }),
  ].join("\n") + "\n");
  writeFileSync(rolloutIdle, [
    JSON.stringify({ timestamp: "2026-12-25T19:00:00Z", type: "event_msg", payload: { type: "task_started" } }),
    JSON.stringify({ timestamp: "2026-12-25T19:00:05Z", type: "event_msg", payload: { type: "task_complete" } }),
  ].join("\n") + "\n");
  writeFileSync(rolloutBlocked, [
    JSON.stringify({ timestamp: "2026-12-25T19:00:06Z", type: "event_msg", payload: { type: "exec_approval_request" } }),
  ].join("\n") + "\n");

  for (const id of [rootId, workingId, idleId, nestedBlockedId]) writeFileSync(join(locks, id + ".lock"), "");

  const db = new DatabaseSync(join(dirs.codex, "state_5.sqlite"));
  try {
    db.exec(`CREATE TABLE threads(
      id TEXT, cwd TEXT, source TEXT, created_at INTEGER, updated_at INTEGER,
      created_at_ms INTEGER, updated_at_ms INTEGER, name TEXT, title TEXT,
      first_user_message TEXT, archived INTEGER, agent_nickname TEXT,
      agent_role TEXT, agent_path TEXT, rollout_path TEXT
    )`);
    const ins = db.prepare("INSERT INTO threads VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    const dbCwd = process.platform === "win32" ? "\\\\?\\" + folder : folder;
    const now = Date.now();
    ins.run(rootId, dbCwd, "cli", 1000, 1000, now - 5000, now, "Orchestrator chat", "Prompt", "Herdr: herdr-ctx-abc123.agent\nRun team", 0, null, null, null, null);
    ins.run(workingId, dbCwd, JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: rootId, depth: 1, agent_path: "/root/auth_audit", agent_nickname: "Parfit", agent_role: "reviewer" } } }),
      1000, 1001, now - 4000, now - 1000, "", "", "", 0, "Parfit", "reviewer", "/root/auth_audit", rolloutWorking);
    ins.run(idleId, dbCwd, JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: rootId, depth: 1, agent_path: "/root/b2", agent_nickname: "Feynman", agent_role: null } } }),
      1000, 1001, now - 3000, now - 500, "", "", "", 0, "Feynman", null, "/root/b2", rolloutIdle);
    ins.run(nestedBlockedId, dbCwd, JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: workingId, depth: 2, agent_path: "/root/auth_audit/leaf", agent_nickname: "Hypatia", agent_role: null } } }),
      1000, 1001, now - 2000, now - 100, "", "", "", 0, "Hypatia", null, "/root/auth_audit/leaf", rolloutBlocked);
    ins.run(closedId, dbCwd, JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: rootId, depth: 1, agent_path: "/root/old", agent_nickname: "OldAgent", agent_role: null } } }),
      1000, 1001, now - 9000, now - 8000, "", "", "", 0, "OldAgent", null, "/root/old", rolloutIdle);
  } finally { db.close(); }

  const result = readSubagents(dirs, { verifyLocks: false });
  assert.equal(result.codex.roots.length, 1);
  assert.equal(result.codex.roots[0].id, rootId);
  assert.equal(result.codex.roots[0].cwd, folder);
  assert.equal(result.codex.roots[0].receipt, "herdr-ctx-abc123.agent");

  const subs = new Map(result.codex.subagents.map(s => [s.id, s]));
  assert.equal(subs.size, 3);
  assert.equal(subs.has(closedId), false);
  assert.equal(subs.get(workingId).name, "Parfit · auth_audit");
  assert.equal(subs.get(workingId).status, "working");
  assert.equal(subs.get(idleId).name, "Feynman · b2");
  assert.equal(subs.get(idleId).status, "idle");
  assert.equal(subs.get(nestedBlockedId).parentId, workingId);
  assert.equal(subs.get(nestedBlockedId).status, "blocked");

  const log = readSubagentLog("codex", workingId, dirs);
  assert.equal(log.ok, true);
  assert.equal(log.status, "working");
  assert.match(log.text, /Inspect auth module/);
  assert.match(log.text, /Reading src\/auth\.js/);
  assert.match(log.text, /TOOL exec: git status/);
  assert.equal(readSubagentLog("codex", "../escape", dirs).ok, false);
});

test("readSubagents and readSubagentLog read AGY subagents, statuses, killed filter and transcripts", t => {
  const { dirs, folder } = setup(t);
  const rootId = randomUUID();
  const runSubId = randomUUID();
  const waitSubId = randomUUID();
  const killedSubId = randomUUID();

  const db = new DatabaseSync(join(dirs.agy, "conversation_summaries.db"));
  try {
    db.exec(`CREATE TABLE conversation_summaries(
      conversation_id TEXT, parent_conversation_id TEXT, spawner_conversation_id TEXT,
      nesting_depth INTEGER, agent_name TEXT, title TEXT, status TEXT,
      not_fully_idle INTEGER, has_waiting_steps INTEGER, killed INTEGER,
      workspace_uris TEXT, last_modified_time TEXT
    )`);
    const ins = db.prepare("INSERT INTO conversation_summaries VALUES(?,?,?,?,?,?,?,?,?,?,?,?)");
    const uri = JSON.stringify([pathToFileURL(folder).href]);
    ins.run(rootId, "", "", 0, "", "Display implicit subagents", "CASCADE_RUN_STATUS_RUNNING", 1, 0, 0, uri, "2026-12-25 19:40:00+00:00");
    ins.run(runSubId, rootId, rootId, 1, "research", "Scan repo", "CASCADE_RUN_STATUS_RUNNING", 1, 0, 0, uri, "2026-12-25 19:40:10+00:00");
    ins.run(waitSubId, "", rootId, 1, "Codebase Researcher", "", "CASCADE_RUN_STATUS_IDLE", 0, 1, 0, uri, "0001-01-01 00:00:00+00:00");
    ins.run(killedSubId, rootId, rootId, 1, "research", "Killed helper", "CASCADE_RUN_STATUS_IDLE", 0, 0, 1, uri, "2026-12-25 19:39:00+00:00");
  } finally { db.close(); }

  const logDir = join(dirs.agy, "brain", runSubId, ".system_generated", "logs");
  mkdirSync(logDir, { recursive: true });
  writeFileSync(join(logDir, "transcript.jsonl"), [
    JSON.stringify({ step_index: 0, source: "SYSTEM", type: "SYSTEM_MESSAGE", created_at: "2026-12-25T19:40:05Z", content: "Inspect layout modules" }),
    JSON.stringify({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", created_at: "2026-12-25T19:40:08Z", content: "Found agents.js tree builder." }),
  ].join("\n") + "\n");

  const result = readSubagents(dirs);
  assert.equal(result.agy.roots.length, 1);
  assert.equal(result.agy.roots[0].title, "Display implicit subagents");
  assert.equal(result.agy.roots[0].cwd, folder);

  const subs = new Map(result.agy.subagents.map(s => [s.id, s]));
  assert.equal(subs.size, 2);
  assert.equal(subs.has(killedSubId), false);
  assert.equal(subs.get(runSubId).name, "research · Scan repo");
  assert.equal(subs.get(runSubId).status, "working");
  assert.equal(subs.get(waitSubId).parentId, rootId);
  assert.equal(subs.get(waitSubId).status, "blocked");
  assert.equal(subs.get(waitSubId).updatedAt, 0);

  const log = readSubagentLog("agy", runSubId, dirs);
  assert.equal(log.ok, true);
  assert.equal(log.status, "working");
  assert.match(log.text, /Inspect layout modules/);
  assert.match(log.text, /Found agents\.js tree builder/);
});

test("attachImplicitSubagents disambiguates same-folder tabs, filters stale AGY idle children and skips remotes", t => {
  const { folder } = setup(t);
  const now = Date.now();
  const cRoot1 = randomUUID(), cRoot2 = randomUUID(), cSub1 = randomUUID(), cSub2 = randomUUID();
  const aRoot1 = randomUUID(), aRoot2 = randomUUID(), aSubRun = randomUUID(), aSubStale = randomUUID();

  const reports = [
    { address: "t1", pane: "p1", status: "working", app: "codex", title: "⠏ First chat | proj", program: { key: "codex", name: "Codex" } },
    { address: "t2", pane: "p2", status: "idle", app: "codex", title: "Second chat | proj", program: { key: "codex", name: "Codex" } },
    { address: "t3", pane: "p3", status: "working", app: "antigravity", program: { key: "antigravity", name: "Antigravity" } },
    { address: "t4", pane: "p4", status: "idle", app: "antigravity", program: { key: "antigravity", name: "Antigravity" } },
    { address: "remote/t5", pane: "p5", status: "working", app: "codex", program: { key: "codex", name: "Codex" } },
  ];
  const terms = [
    { address: "t1", state: "live", cwd: folder, created_ms: now - 10_000, title: "⠏ First chat | proj", argv: ["codex"] },
    { address: "t2", state: "live", cwd: folder, created_ms: now - 20_000, title: "Second chat | proj", argv: ["-LaunchFile", "herdr-ctx-second.agent.json"] },
    { address: "t3", state: "live", cwd: folder, created_ms: now - 10_000, report: { app: "antigravity", title: "Task One" } },
    { address: "t4", state: "live", cwd: folder, created_ms: now - 10_000, report: { app: "antigravity", title: "Task Two" } },
    { address: "remote/t5", state: "live", cwd: folder, created_ms: now - 10_000 },
  ];
  const snapshot = {
    codex: {
      roots: [
        { id: cRoot1, cwd: folder, name: "First chat", receipt: null, createdAt: now - 9500, updatedAt: now },
        { id: cRoot2, cwd: folder, name: "Other name", receipt: "herdr-ctx-second.agent", createdAt: now - 19500, updatedAt: now },
      ],
      subagents: [
        { id: cSub1, parentId: cRoot1, name: "Parfit · c1", status: "working", createdAt: now - 5000, updatedAt: now },
        { id: cSub2, parentId: cRoot2, name: "Euler · c2", status: "idle", createdAt: now - 4000, updatedAt: now },
      ],
    },
    agy: {
      roots: [
        { id: aRoot1, cwd: folder, title: "Task One", status: "working", updatedAt: now },
        { id: aRoot2, cwd: folder, title: "Task Two", status: "idle", updatedAt: now },
      ],
      subagents: [
        { id: aSubRun, parentId: aRoot1, name: "research · Live", status: "working", updatedAt: now },
        { id: aSubStale, parentId: aRoot2, name: "research · Old", status: "idle", updatedAt: now - 3_600_000 },
      ],
    },
  };

  const attached = attachImplicitSubagents(reports, terms, snapshot);
  assert.deepEqual(
    attached.map(item => ({ parent: item.parent, name: item.name, status: item.status }))
      .sort((a, b) => a.parent.localeCompare(b.parent)),
    [
      { parent: "t1", name: "Parfit · c1", status: "working" },
      { parent: "t2", name: "Euler · c2", status: "idle" },
      { parent: "t3", name: "research · Live", status: "working" },
    ],
  );
});

test("Agents sidebar renders implicit subagents and opens SubagentView with parent navigation", async t => {
  const { folder, space, overlays } = setup(t);
  const cx = taskContext();
  const rootId = randomUUID();
  const subId = randomUUID();
  const childSubId = randomUUID();
  const now = Date.now();

  const snapshot = {
    codex: {
      roots: [{ id: rootId, cwd: folder, name: "Build pipeline", receipt: null, createdAt: now - 5000, updatedAt: now }],
      subagents: [
        { id: subId, parentId: rootId, name: "Franklin · c2", role: "worker", agentPath: "/root/c2", status: "working", createdAt: now - 3000, updatedAt: now },
        { id: childSubId, parentId: subId, name: "Gauss · c2_sub", role: "", agentPath: "/root/c2/c2_sub", status: "idle", createdAt: now - 2000, updatedAt: now },
      ],
    },
    agy: { roots: [], subagents: [] },
  };
  let resolveLog;
  host.execLocal = (_program, args) => {
    if (args[1] === "subagents") return { code: 0, stdout: JSON.stringify(snapshot), stderr: "" };
    if (args[1] === "subagent-log") {
      return new Promise(resolve => { resolveLog = resolve; });
    }
    return { code: 1, stdout: "", stderr: "" };
  };

  host.agentList = [{
    address: "t1", space: space.id, pane: "p1", tab: "tab1", status: "working", app: "codex",
    title: "⠏ Build pipeline | proj", program: { key: "codex", name: "Codex" }, seq: 1,
  }];
  host.terminalsList = [
    { address: "t1", state: "live", cwd: folder, created_ms: now - 5000, title: "⠏ Build pipeline | proj", program: { key: "codex", name: "Codex" } },
    { address: "hc1", state: "live", parent: "t1", status: "working", name: "explicit-hc", program: { key: "codex", name: "Codex" } },
  ];

  const panel = new Agents();
  panel.init({}, cx);
  await cx.drain();

  const text = renderText(panel, cx);
  assert.ok(text.includes("explicit-hc"));
  assert.ok(text.includes("Franklin · c2"));
  assert.ok(text.includes("Gauss · c2_sub"));

  const buttons = renderButtons(panel, cx);
  buttons.get("sub-hc1")({}, cx);
  assert.deepEqual(host.commands.pop(), { command: "terminal.peek", args: { terminal: "hc1" } });

  buttons.get(`sub-implicit:codex:${subId}`)({}, cx);
  const spec = overlays.pop();
  assert.equal(spec.props.part, "subagentView");
  assert.equal(spec.props.id, subId);

  const view = new SubagentView();
  view.init({ ...spec.props, overlay: "ov-1" }, cx);
  assert.ok(renderText(view, cx).includes("Загрузка…"));
  await Promise.resolve();
  resolveLog({ code: 0, stdout: JSON.stringify({ ok: true, status: "idle", text: "[12:00:00] AGENT:\nFinished check" }), stderr: "" });
  await cx.drain();
  assert.equal(view.status, "idle");
  assert.equal(view.text, "[12:00:00] AGENT:\nFinished check");
  assert.ok(renderText(view, cx).includes("Родительский терминал"));

  selectLanguage("en");
  assert.ok(renderText(view, cx).includes("Parent terminal"));

  renderButtons(view, cx).get("sv-parent")({}, cx);
  assert.deepEqual(host.closedOverlays.pop(), "ov-1");
  assert.deepEqual(host.commands.pop(), { command: "pane.focus", args: { pane: "p1" } });

  // Late response after close is ignored cleanly.
  view.reload(cx);
  await Promise.resolve();
  view.close();
  resolveLog({ code: 0, stdout: JSON.stringify({ ok: true, status: "working", text: "stale update" }), stderr: "" });
  await cx.drain();
  assert.equal(view.text, "[12:00:00] AGENT:\nFinished check");
  panel.close();
});
