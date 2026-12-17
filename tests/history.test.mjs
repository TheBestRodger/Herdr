import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { host, renderButtons, renderText, taskContext } from "./host.mjs";
import { readHistory } from "../mods/herdr-ru-en/history-reader.cjs";

const { default: History, resumeChat } = await import("../mods/herdr-ru-en/history.js");
const { historyEntries, openWorkspace, rememberWorkspaces } = await import("../mods/herdr-ru-en/project-history.js");
const { sshWorkspacePath, sshProjectInstructions } = await import("../mods/herdr-ru-en/projects.js");
const { selectLanguage } = await import("../mods/herdr-ru-en/language.js");
const { default: Chrome } = await import("../mods/herdr-ru-en/workspace-chrome.js");

function setup(t) {
  const saved = { ...host };
  const parent = realpathSync(tmpdir()), root = mkdtempSync(join(parent, "herdr-history-"));
  const folder = join(root, "Проект A");
  Object.assign(host, { commands: [], prefs: new Map(), calls: [], closedOverlays: [], appHomeDir: root, homeDir: parent,
    spaces: [{ id: "s1", active: true, named: true, name: "Проект A", folder, tabs: [] }] });
  t.after(() => {
    Object.assign(host, saved);
    assert.equal(dirname(realpathSync(root)), parent);
    rmSync(root, { force: true, recursive: true });
  });
  const dirs = {};
  for (const agent of ["codex", "agy", "deepseek", "claude"]) {
    dirs[agent] = join(root, agent);
    mkdirSync(dirs[agent]);
  }
  return { root, folder, dirs };
}

test("history reads compressed Codex sessions, AGY folders and separate Claude profiles without replay data", async t => {
  const { root, folder, dirs } = setup(t);
  const ssh = { target: "test-host", folder: "/srv/demo" };
  const local = sshWorkspacePath("old");
  const codex = new DatabaseSync(join(dirs.codex, "state_5.sqlite"));
  const rollout = join(dirs.codex, "rollout.jsonl");
  writeFileSync(rollout + ".zst", "private transcript");
  const id = randomUUID();
  try {
    codex.exec("CREATE TABLE threads(id, cwd, updated_at, name, title, first_user_message, archived, source, rollout_path)");
    const insert = codex.prepare("INSERT INTO threads VALUES(?,?,?,?,?,?,?,?,?)");
    const path = process.platform === "win32" ? "\\\\?\\" + local : local;
    insert.run(id, path, 12, "Session name", "full prompt", sshProjectInstructions(ssh), 0, "cli", rollout);
    for (const [source, archived, file, invalid] of [
      ["cli", 1, rollout], ["exec", 0, rollout], ["cli", 0, "missing"], ["cli", 0, rollout, "--last"],
    ]) insert.run(invalid || randomUUID(), root, 21, "", "ignored", "", archived, source, file);
  } finally { codex.close(); }
  const agy = new DatabaseSync(join(dirs.agy, "conversation_summaries.db"));
  mkdirSync(join(dirs.agy, "conversations"));
  try {
    agy.exec("CREATE TABLE conversation_summaries(conversation_id, workspace_uris, title, last_modified_time, step_count, parent_conversation_id)");
    for (const parent of [null, randomUUID()]) {
      const session = randomUUID();
      writeFileSync(join(dirs.agy, "conversations", session + ".db"), "");
      agy.prepare("INSERT INTO conversation_summaries VALUES(?,?,?,?,?,?)")
        .run(session, JSON.stringify([pathToFileURL(folder).href]), "AGY title", "2026-01-02 12:34:56+00:00", 4, parent);
    }
  } finally { agy.close(); }
  for (const dir of [dirs.claude, dirs.deepseek]) {
    const projects = join(dir, "projects", "test");
    mkdirSync(projects, { recursive: true });
    const sessionId = randomUUID();
    writeFileSync(join(projects, sessionId + ".jsonl"), "private transcript");
    const line = { project: folder, sessionId, display: "First\nturn", timestamp: 100 };
    writeFileSync(join(dir, "history.jsonl"), [line, { ...line, display: "other turn", timestamp: 200 },
      { ...line, sessionId: randomUUID() }].map(row => JSON.stringify(row)).join("\n") + "\n{");
  }
  const { chats, failed } = await readHistory(dirs);
  assert.deepEqual(failed, []);
  assert.deepEqual(chats.map(item => item.agent), ["agy", "codex", "claude", "deepseek"]);
  assert.equal(chats[0].folder, folder);
  assert.deepEqual(chats[1], { id, agent: "codex", folder: local, title: "Session name", ssh, updated: 12000 });
  assert.equal(chats[2].updated, 200);
  assert.equal(chats[3].title, "First turn");
  assert.doesNotMatch(JSON.stringify(chats), /full prompt|private transcript|other turn|ignored/);
  writeFileSync(join(dirs.codex, "state_5.sqlite"), "broken");
  const partial = await readHistory(dirs);
  assert.deepEqual(partial.failed, ["codex"]);
  assert.equal(partial.chats.length, 3);
});

test("older Codex metadata and Claude sessions without typed history can still be resumed", async t => {
  const { dirs, folder } = setup(t);
  const codex = new DatabaseSync(join(dirs.codex, "state_4.sqlite"));
  const rollout = join(dirs.codex, "rollout.jsonl");
  writeFileSync(rollout, "private");
  try {
    codex.exec("CREATE TABLE threads(id, cwd, updated_at, title, source, archived, rollout_path)");
    codex.prepare("INSERT INTO threads VALUES(?,?,?,?,?,?,?)").run(randomUUID(), folder, 123, "older", "cli", 0, rollout);
  } finally { codex.close(); }
  const project = join(dirs.claude, "projects", "test");
  mkdirSync(project, { recursive: true });
  const id = randomUUID();
  writeFileSync(join(project, id + ".jsonl"), JSON.stringify({ sessionId: id, cwd: folder, message: "private" }));
  const { chats, failed } = await readHistory(dirs);
  assert.deepEqual(failed, []);
  assert.equal(chats.length, 2);
  assert.equal(chats[0].folder, folder);
  assert.equal(chats[0].id, id);
  assert.equal(chats[1].title, "older");
  assert.doesNotMatch(JSON.stringify(chats), /private/);
});

test("workspace names survive empty startup, closure and reopen without confusing a machine with a local folder", t => {
  const { folder } = setup(t);
  host.spaces.push({ id: "remote/s1", machine: "remote", folder, tabs: [] });
  rememberWorkspaces();
  host.spaces = [];
  rememberWorkspaces();
  const { projects } = historyEntries([], [{ folder, name: "different" }]);
  assert.equal(projects.length, 2);
  openWorkspace(projects[0]);
  assert.deepEqual(host.commands.pop(), { command: "space.new", args: { name: "Проект A", folder, machine: "" } });
  openWorkspace(projects[1]);
  assert.equal(host.commands.pop().args.machine, "remote");
  host.spaces = [{ id: "new", folder, tabs: [] }];
  openWorkspace(projects[0]);
  assert.deepEqual(host.commands.pop(), { command: "space.select", args: { id: "new" } });
});

test("reopening an SSH folder finds prior chats without carrying forward SSH permission", t => {
  setup(t);
  const ssh = { target: "prod", folder: "/srv/Пример" }, key = "herdr-customs.ru-en.ssh-projects";
  const chat = { agent: "agy", id: randomUUID(), folder: sshWorkspacePath("s1") };
  host.prefs.set(key, [{ ...ssh, space: "s1", allowAgentSsh: true }]);
  rememberWorkspaces();
  host.spaces = [];
  host.prefs.set(key, []);
  assert.throws(() => resumeChat(historyEntries([chat]).chats[0]), /SSH/);
  host.spaces = [{ id: "s2", active: true, tabs: [] }];
  host.prefs.set(key, [{ ...ssh, space: "s2" }]);
  rememberWorkspaces();
  const old = sshWorkspacePath("legacy");
  const chats = historyEntries([chat, { ...chat, folder: old, agent: "codex", ssh }, { ...chat, folder: old },
    { ...chat, folder: sshWorkspacePath("other"), ssh: { ...ssh, target: "untrusted" } }]).chats;
  assert.ok(chats.slice(0, 3).every(row => row.project.active));
  assert.equal(chats[3].project, undefined);
  assert.throws(() => resumeChat(chats[0]), /SSH/);
  host.prefs.set(key, [{ ...ssh, space: "s2", allowAgentSsh: true }]);
  assert.throws(() => resumeChat(chats[3]), /SSH/);
  assert.equal(host.commands.length, 0);
  resumeChat(chats[0]);
  assert.equal(host.commands[0].args.space, "s2");
  assert.equal(host.commands[0].args.folder, chat.folder);
  resumeChat(chats[1]);
  assert.ok(host.commands[1].args.argv.includes("permissions.herdr-ssh.network.enabled=true"));
  assert.deepEqual(host.commands[1].args.argv.slice(-2), ["resume", chat.id]);
});

test("resume uses the selected UUID, never a stored command, latest chat or initial prompt", t => {
  const { folder } = setup(t);
  const id = randomUUID(), base = { folder, project: { folder }, id, title: "untrusted text", prompt: "old task" };
  for (const [agent, argv] of Object.entries({
    codex: ["codex", "--no-daemon", "resume", id], agy: ["agy", "--conversation", id], claude: ["claude", "--resume", id],
  })) {
    resumeChat({ ...base, agent });
    const command = host.commands.pop();
    assert.equal(command.command, "tab.new");
    assert.deepEqual(command.args.argv, argv);
    assert.equal(command.args.space, "s1");
    assert.equal(command.args.folder, folder);
    assert.doesNotMatch(JSON.stringify(command), /untrusted text|old task/);
  }
  host.spaces = [];
  resumeChat({ ...base, agent: "deepseek" });
  const deep = host.commands.pop();
  assert.equal(deep.command, "space.new");
  assert.ok(deep.args.argv.some(arg => /deepseek\.(ps1|sh)$/.test(arg)));
  assert.deepEqual(deep.args.argv.slice(-2), [process.platform === "win32" ? "-ResumeId" : "", id]);
  assert.throws(() => resumeChat({ ...base, agent: "codex", id: "--last" }));
  assert.throws(() => resumeChat({ ...base, agent: "custom" }));
  assert.equal(host.commands.length, 0);
  assert.equal(host.calls.length, 0);
});

test("History sidebar entry, search and project filters work in both languages after a reload", async t => {
  const { folder, root } = setup(t), cx = taskContext();
  const chats = [
    { agent: "codex", id: randomUUID(), folder, title: "first" },
    { agent: "codex", id: randomUUID(), folder, title: "second" },
    { agent: "agy", id: randomUUID(), folder: join(root, "other"), title: "third" },
  ];
  const mod = join(root, "mods", "herdr-ru-en");
  mkdirSync(mod, { recursive: true });
  writeFileSync(join(mod, "history-reader.cjs"), "console.log(JSON.stringify(" + JSON.stringify({ chats, failed: [] }) + "));");
  host.props = { footer: true };
  let overlay;
  host.openOverlay = spec => { overlay = spec; };
  renderButtons(new Chrome(), cx).get("history")({}, cx);
  assert.equal(overlay.props.part, "history");
  const view = new History();
  view.init({ overlay: "test" }, cx);
  await cx.drain();
  const click = id => renderButtons(view, cx).get("history-" + id)({}, cx);
  assert.ok(renderText(view, cx).includes("История"));
  assert.ok(renderText(view, cx).includes("first"));
  assert.ok(!renderText(view, cx).includes("third"));
  selectLanguage("en");
  click("all");
  assert.ok(renderText(view, cx).includes("History"));
  assert.ok(renderText(view, cx).includes("third"));
  click("projects");
  assert.ok(renderText(view, cx).includes("Проект A"));
  assert.deepEqual(host.commands, []);
  click("current");
  view.search.set_value("SECOND");
  click("entry-0");
  assert.equal(host.commands[0].args.argv.at(-1), chats[1].id);
  assert.deepEqual(host.closedOverlays, ["test"]);
  view.close();
});
