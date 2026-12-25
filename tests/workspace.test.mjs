import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { Button, div, exec, host, renderButtons, renderHandlers, renderText, taskContext, v_virtual_list } from "./host.mjs";
import "./models.test.mjs";
import "./launcher.test.mjs";
import "./consensus.test.mjs";
import "./transport.test.mjs";
import "./protocol.test.mjs";
import "./run-view.test.mjs";
import "./pipeline.test.mjs";
import "./pipeline-time.test.mjs";
import "./files-layout.test.mjs";
import "./file-document.test.mjs";
import "./files-open.test.mjs";
import "./file-editor.test.mjs";
import "./context-search.test.mjs";
import "./history.test.mjs";
import "./workspace-ui.test.mjs";

const { default: Changes } = await import("../mods/herdr-ru-en/changes.js");
const { default: Files } = await import("../mods/herdr-ru-en/files.js");
const { MATCH_LIMIT, locateHit, readSearchExcerpt, searchProject } = await import("../mods/herdr-ru-en/project-search.js");
const { openFileSearch } = await import("../mods/herdr-ru-en/file-search.js");
const { selectLanguage } = await import("../mods/herdr-ru-en/language.js");
const { default: Tabs } = await import("../mods/herdr-ru-en/tabs.js");
const { default: Spaces } = await import("../mods/herdr-ru-en/spaces.js");
const { default: WorkspaceChrome } = await import("../mods/herdr-ru-en/workspace-chrome.js");
const { default: NewMenu } = await import("../mods/herdr-ru-en/new-menu.js");
const { default: Orchestration, MAX_REVIEW_ROUNDS } = await import("../mods/herdr-ru-en/orchestration.js");
const { savedPipelines, teamRoles, pipelineSettings } = await import("../mods/herdr-ru-en/pipelines.js");
const { default: AgentOptionsPopup, agentEffortsForModel, buildAgentArgs } = await import("../mods/herdr-ru-en/agent-options.js");
const { default: ContextPanel } = await import("../mods/herdr-ru-en/context-panel.js");
const { bundledFile, contextHistory, contextProject, discoverFiles, fileKey, selectFile, selectedFiles, terminalReceipt } =
  await import("../mods/herdr-ru-en/context-files.js");
const { startAgent } = await import("../mods/herdr-ru-en/launchers.js");
const { interactiveAgentArgs, isDeepSeek, prepareAgentLaunchArgs, rememberSshSpaces, unreportedAgentTabs } = await import("../mods/herdr-ru-en/projects.js");
const { default: CopyView, terminalSelection } = await import("../mods/herdr-ru-en/copy-view.js");
const { default: Servers, savedHosts } = await import("../mods/herdr-ru-en/servers.js");

function project(t) {
  const parent = realpathSync(tmpdir());
  const root = mkdtempSync(join(parent, "herdr-test-"));
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), parent);
    rmSync(root, { recursive: true, force: true });
  });
  host.space = { id: "s1", active: true, folder: root, named: true, tabs: [] };
  host.spaces = null;
  host.calls.length = host.commands.length = host.closedOverlays.length = 0;
  host.terminalReads = 0;
  host.focusedState = null;
  host.terminalsList = [];
  host.agentList = [];
  host.notifications.length = 0;
  host.appHomeDir = null;
  host.lists.clear();
  host.prefs.clear();
  return root;
}

async function git(root, ...args) {
  const result = await exec("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost",
    "-c", "commit.gpgSign=false", ...args], { cwd: root });
  assert.equal(result.code, 0, result.stderr);
  return result.stdout.trimEnd();
}

async function changes(cx) {
  const panel = new Changes();
  panel.init({}, cx);
  await cx.drain();
  assert.ok(panel.canAct(), panel.error);
  return panel;
}

async function confirmable(panel, cx) {
  panel.requestDiscard(cx);
  panel.discard(cx);
  assert.ok(!panel.operation, "wait for the baseline before accepting confirmation");
  await cx.drain();
  assert.ok(panel.prompt?.snapshot, panel.note?.detail);
}

for (const kind of ["worktree", "index", "untracked"]) {
  test("discard requires fresh confirmation after a same-status edit to the " + kind, async t => {
    const root = project(t), cx = taskContext(), file = join(root, "tracked file.txt");
    const extra = join(root, "новый [1].bin");
    await git(root, "init", "-qb", "main");
    writeFileSync(file, "base"); await git(root, "add", "."); await git(root, "commit", "-qm", "base");
    writeFileSync(file, "index"); await git(root, "add", "."); writeFileSync(file, "working");
    writeFileSync(extra, Buffer.from([0, 1, 2]));
    const panel = await changes(cx);
    await confirmable(panel, cx);
    if (kind === "worktree") writeFileSync(file, "new work");
    if (kind === "untracked") writeFileSync(extra, Buffer.from([0, 2, 1]));
    if (kind === "index") {
      writeFileSync(file, "new index"); await git(root, "add", "--", "tracked file.txt"); writeFileSync(file, "working");
    }
    const displayed = panel.statusSnapshot;
    panel.discard(cx); await cx.drain();
    assert.equal(panel.statusSnapshot, displayed);
    assert.match(panel.note?.detail ?? "", /confirm again/);
    assert.equal(readFileSync(file, "utf8"), kind === "worktree" ? "new work" : "working");
    assert.equal(await git(root, "show", ":tracked file.txt"), kind === "index" ? "new index" : "index");
    assert.deepEqual([...readFileSync(extra)], kind === "untracked" ? [0, 2, 1] : [0, 1, 2]);
    await confirmable(panel, cx);
    panel.discard(cx); await cx.drain();
    assert.equal(readFileSync(file, "utf8"), "base");
    assert.equal(existsSync(extra), false);
    assert.equal(panel.worktree.count, 0, panel.note?.detail);
  });
}

test("discard before the first commit preserves ignored files and handles literal path names", async t => {
  const root = project(t), cx = taskContext();
  await git(root, "init", "-qb", "main");
  writeFileSync(join(root, ".git", "info", "exclude"), "ignored.bin\n");
  writeFileSync(join(root, "ignored.bin"), "keep");
  writeFileSync(join(root, "[staged] file"), "staged");
  await git(root, "--literal-pathspecs", "add", "--", "[staged] file");
  writeFileSync(join(root, "-untracked"), "new");
  const panel = await changes(cx);
  await confirmable(panel, cx);
  panel.discard(cx); await cx.drain();
  assert.equal(panel.worktree.count, 0, panel.note?.detail);
  assert.equal(readFileSync(join(root, "ignored.bin"), "utf8"), "keep");
  assert.ok(!existsSync(join(root, "[staged] file")) && !existsSync(join(root, "-untracked")));
});

for (const kind of ["ignored file", "nested repository"]) {
  test("discard protects a directory containing a new " + kind + " before replacing it with a tracked file", async t => {
    const root = project(t), cx = taskContext(), slot = join(root, "slot"), saved = join(root, "saved");
    await git(root, "init", "-qb", "main");
    writeFileSync(join(root, ".git", "info", "exclude"), "keep.bin\n/saved/\n");
    writeFileSync(slot, "base"); await git(root, "add", "."); await git(root, "commit", "-qm", "base");
    unlinkSync(slot); mkdirSync(slot); mkdirSync(saved);
    writeFileSync(join(slot, "visible"), "confirmed");
    const panel = await changes(cx);
    await confirmable(panel, cx);
    const name = kind === "ignored file" ? "keep.bin" : "nested";
    const item = join(slot, name);
    if (kind === "ignored file") writeFileSync(item, "keep");
    else await git(root, "init", "-q", item);
    panel.discard(cx); await cx.drain();
    assert.match(panel.note?.detail ?? "", /Move ignored files or nested repositories/);
    assert.equal(panel.note.folder, "slot");
    assert.equal(readFileSync(join(slot, "visible"), "utf8"), "confirmed");
    renameSync(item, join(saved, name));
    panel.refresh(cx, true); await cx.drain();
    await confirmable(panel, cx);
    panel.discard(cx); await cx.drain();
    assert.equal(readFileSync(slot, "utf8"), "base");
    if (kind === "ignored file") assert.equal(readFileSync(join(saved, name), "utf8"), "keep");
    else assert.ok(existsSync(join(saved, name, ".git", "HEAD")));
    assert.equal(panel.worktree.count, 0, panel.note?.detail);
  });
}

test("the changed file list and its preview compare a merge to its first parent", async t => {
  const root = project(t), cx = taskContext();
  await git(root, "init", "-qb", "main");
  async function commit(name) {
    writeFileSync(join(root, name), name); await git(root, "add", "."); await git(root, "commit", "-qm", name);
  }
  await commit("base"); await git(root, "switch", "-qc", "feature"); await commit("added");
  await git(root, "switch", "-q", "main"); await commit("main-only"); await git(root, "merge", "-q", "--no-edit", "feature");
  const panel = await changes(cx);
  panel.selectRow(panel.headHash, cx); await cx.drain();
  const { files } = panel.commitFilesCache.get(panel.headHash);
  assert.deepEqual(files.map(f => f.path), ["added"]);
  panel.pickFile(files[0], null, cx); await cx.drain();
  assert.ok(panel.rows.some(row => row.kind === "+" && row.text === "added"));
});

async function trackedProject(t) {
  const root = project(t);
  const remote = join(root, "shared.git"), peer = join(root, "peer"), work = join(root, "work");
  await git(root, "init", "--bare", "-qb", "release", remote);
  await git(root, "init", "-qb", "release", peer);
  await git(peer, "commit", "--allow-empty", "-qm", "base");
  await git(peer, "remote", "add", "team", remote);
  await git(peer, "push", "-qu", "team", "release");
  await git(root, "clone", "-q", "--origin", "team", remote, work);
  await git(work, "branch", "-m", "my-work");
  await git(work, "config", "user.name", "Test");
  await git(work, "config", "user.email", "test@localhost");
  host.space.folder = work;
  return { root, remote, peer, work };
}

for (const connection of ["local", "SSH"]) {
  test(`Changes offers Pull for unseen remote commits and Push after committing (${connection})`, async t => {
    const { root, remote, peer, work } = await trackedProject(t), cx = taskContext();
    if (connection === "SSH") {
      host.prefs.set("herdr-customs.ru-en.ssh-projects", [{ space: "s1", target: "test-host", folder: work.replaceAll("\\", "/") }]);
      // Run the actual SSH payload through Git's shell in the temporary project.
      host.execSsh = args => {
        assert.equal(args.at(-2), "test-host");
        return exec("git", ["-c", "alias.herdr-test-ssh=!" + args.at(-1), "herdr-test-ssh"], { cwd: root });
      };
      t.after(() => { delete host.execSsh; });
    }

    const panel = await changes(cx);
    const buttons = () => renderButtons(panel, cx);
    assert.equal(panel.sync?.state, "synced", panel.sync?.detail);
    assert.equal(buttons().has("git-push"), false);
    const base = panel.headHash;
    await git(peer, "commit", "--allow-empty", "-qm", "incoming");
    await git(peer, "push", "-q", "team", "release");
    const incoming = await git(peer, "rev-parse", "HEAD");
    panel.sync.checkedAt = 1; // Next regular poll, before any fetch in the working clone.
    panel.refresh(cx); await cx.drain();
    assert.equal(panel.sync.state, "incoming", panel.sync.detail);
    assert.equal(await git(work, "rev-parse", "team/release"), base);
    assert.equal(buttons().has("git-push"), false);
    buttons().get("git-pull")({}, cx); await cx.drain();
    assert.equal(panel.headHash, incoming, panel.note?.detail);
    assert.equal(panel.graphRows[0].id, incoming);
    assert.equal(panel.sync.state, "synced");

    writeFileSync(join(work, "change.txt"), "local change");
    await git(work, "add", "change.txt");
    panel.refresh(cx, true); await cx.drain();
    panel.message = "outgoing";
    buttons().get("commit")({}, cx); await cx.drain();
    assert.equal(panel.worktree.count, 0, panel.note?.detail);
    assert.equal(panel.sync.state, "outgoing");
    panel.toggleBranchPicker("graph", cx);
    panel.chooseGraph("refs/remotes/team/release", cx); await cx.drain();

    // A file can change after the button was drawn.
    const push = buttons().get("git-push");
    writeFileSync(join(work, "change.txt"), "another edit");
    push({}, cx); await cx.drain();
    assert.match(panel.note?.detail ?? "", /Commit all changes/);
    assert.equal(await git(remote, "rev-parse", "release"), incoming);
    assert.equal(buttons().has("git-push"), false);
    writeFileSync(join(work, "change.txt"), "local change");
    panel.refresh(cx, true); await cx.drain();

    await git(work, "branch", "private");
    await git(work, "config", "remote.team.push", "refs/heads/*:refs/heads/*");
    buttons().get("git-push")({}, cx); await cx.drain();
    assert.equal(await git(remote, "rev-parse", "release"), panel.headHash, panel.note?.detail);
    assert.equal(await git(remote, "for-each-ref", "--format=%(refname)", "refs/heads/"), "refs/heads/release");
    assert.equal(panel.sync.state, "synced");
    assert.equal(panel.graphChoice, "refs/remotes/team/release");
    assert.equal(panel.graphRows[0].id, panel.headHash);
  });
}

test("a rejected push offers a pull and an upstream change cancels a stale push", async t => {
  const { remote, peer, work } = await trackedProject(t), cx = taskContext();
  await git(work, "commit", "--allow-empty", "-qm", "outgoing");
  const panel = await changes(cx), outgoing = panel.headHash;
  const buttons = () => renderButtons(panel, cx);
  await git(peer, "commit", "--allow-empty", "-qm", "incoming");
  await git(peer, "push", "-q");
  const incoming = await git(peer, "rev-parse", "HEAD");
  buttons().get("git-push")({}, cx); await cx.drain();
  assert.equal(panel.note?.label, "Push failed");
  assert.equal(panel.headHash, outgoing);
  assert.equal(await git(remote, "rev-parse", "release"), incoming);
  assert.equal(panel.sync.state, "incoming");

  await git(work, "fetch", "-q", "team");
  await git(work, "config", "pull.rebase", "false");
  panel.refresh(cx, true); await cx.drain();
  assert.equal(panel.sync.state, "diverged");
  assert.equal(buttons().has("git-push"), false);
  buttons().get("git-pull")({}, cx); await cx.drain();
  assert.deepEqual(panel.commits[0].parents, [outgoing, incoming], panel.note?.detail);
  assert.equal(panel.sync.state, "outgoing");

  await git(work, "config", "branch.my-work.merge", "refs/heads/another");
  buttons().get("git-push")({}, cx); await cx.drain();
  assert.equal(panel.note?.detail, "The remote configuration changed. Try again.");
  assert.equal(await git(remote, "for-each-ref", "--format=%(refname)", "refs/heads/"), "refs/heads/release");
  assert.equal(await git(remote, "rev-parse", "release"), incoming);
});

test("file refresh batches open directories, prunes a missing subtree and updates only notified folders", async t => {
  const root = project(t), cx = taskContext();
  await git(root, "init", "-qb", "main");
  const folders = Array.from({ length: 10 }, (_, i) => "folder " + i);
  for (const name of folders) mkdirSync(join(root, name));
  const nested = folders[0] + "/nested";
  mkdirSync(join(root, nested));
  const panel = new Files();
  panel.watch = (root, context) => { context.watch = { root }; };
  panel.init({}, cx); await cx.drain();
  panel.folders = new Set([...folders, nested]);
  panel.context.listAll = true;
  host.calls.length = 0;
  panel.refresh(cx); await cx.drain();
  assert.equal(host.calls.filter(call => call.program !== "git").length, 1);
  assert.deepEqual(panel.entries.get(nested), []);

  const removed = join(root, folders[0]);
  assert.equal(dirname(realpathSync(removed)), root);
  rmSync(removed, { recursive: true });
  writeFileSync(join(root, folders[1], "visible"), "");
  writeFileSync(join(root, folders[2], "later"), "");
  panel.changedFolders([removed, join(root, folders[1], "visible")], panel.context);
  panel.refresh(cx); await cx.drain();
  assert.ok(!panel.folders.has(folders[0]) && !panel.entries.has(nested));
  assert.deepEqual(panel.entries.get(folders[1]).map(e => e.name), ["visible"]);
  assert.deepEqual(panel.entries.get(folders[2]), []);
  assert.ok(Object.entries(panel.marks).some(([path, mark]) => path.endsWith("/folder 1/visible") && mark === "A"));
  panel.changedFolders([root], panel.context);
  panel.refresh(cx); await cx.drain();
  assert.deepEqual(panel.entries.get(folders[2]).map(e => e.name), ["later"]);
  assert.equal(panel.error, null);
});

test("file search scans the selected folder, honors ignores and filters, and locates individual Unicode matches", async t => {
  const root = project(t), folder = join(root, "sub project");
  await git(root, "init", "-qb", "main");
  mkdirSync(join(folder, "src"), { recursive: true });
  mkdirSync(join(folder, ".config"));
  mkdirSync(join(folder, "node_modules"));
  writeFileSync(join(root, "outside.txt"), "Ёж");
  writeFileSync(join(folder, ".gitignore"), "ignored.txt\n");
  for (const name of ["ignored.txt", "node_modules/dep.js", "notes.log"]) writeFileSync(join(folder, name), "Ёж");
  writeFileSync(join(folder, "binary"), Buffer.from("Ёж\0x"));
  writeFileSync(join(folder, ".config", "keep.ts"), "hidden setting\r\n");
  const filename = "src/-[тест] 'x'.js";
  writeFileSync(join(folder, filename), "first\r\n😀 ёж, ЁЖ и ёжик.\r\n");
  const find = (options = {}) => searchProject({ cwd: folder, on: null }, { query: "Ёж", include: "", exclude: "", ...options });
  const all = await find();
  assert.deepEqual(all.groups.map(g => g.path), ["notes.log", filename]);
  assert.equal(all.count, 4);
  const words = await find({ wholeWord: true, exclude: "*.log" });
  assert.deepEqual(words.groups[0].hits.map(h => [h.line, h.column, h.matched]), [[2, 3, "ёж"], [2, 7, "ЁЖ"]]);
  assert.equal((await find({ query: "ёж", matchCase: true, include: "src/**" })).count, 2);
  assert.equal((await find({ query: "ё[жз]", regex: true, include: "*.js, *.ts", exclude: "src/" })).count, 0);
  assert.equal((await find({ query: "setting$", regex: true, include: "**/*.{js,ts}" })).groups[0].path, ".config/keep.ts");
  assert.equal((await find({ query: ".*" })).count, 0);
  await assert.rejects(find({ query: "[", regex: true }));
});

test("file search works outside Git, treats shell punctuation literally and bounds common queries", async t => {
  const root = project(t), token = "-e '[x]' $HOME ; &";
  writeFileSync(join(root, "source.txt"), token + "\n" + "find me\n".repeat(MATCH_LIMIT + 2));
  const find = query => searchProject({ cwd: root, on: null }, { query, include: "", exclude: "" });
  assert.equal((await find(token)).groups[0].hits[0].matched, token);
  const result = await find("FIND ME");
  assert.equal(result.count, MATCH_LIMIT);
  assert.equal(result.limited, true);
  assert.equal(result.groups[0].hits.at(-1).line, MATCH_LIMIT + 1);
  // Newlines in queries must not split -e patterns into an empty catch-all or broken PCRE.
  assert.equal((await searchProject({ cwd: root, on: null }, { query: "find me\n" })).count, 0);
  assert.equal((await searchProject({ cwd: root, on: null }, { query: "find me\r\n", wholeWord: true })).count, 0);
  // Excerpts must read files named --help or -h instead of triggering Git alias help output.
  writeFileSync(join(root, "--help"), "line1\nneedle here\nline3\n");
  writeFileSync(join(root, "-h"), "alpha\nbeta\n");
  assert.equal(await readSearchExcerpt({ cwd: root, on: null }, "--help", 2), "needle here\nline3\n");
  assert.equal(await readSearchExcerpt({ cwd: root, on: null }, "-h", 2), "beta\n");
  assert.equal(await readSearchExcerpt({ cwd: root, on: null }, "--help", 0), null);
  assert.equal(locateHit("only line\n", { line: 2, column: 0, length: 0, matched: "" }, 1), null);
  assert.deepEqual(locateHit("only line\n", { line: 1, column: 9, length: 0, matched: "" }, 1), { start: 9, end: 9 });
});

test("file search falls back to -F -w and -E when Git lacks PCRE2 support", async t => {
  const root = project(t);
  writeFileSync(join(root, "app.js"), "const foo = 1;\nconst foobar = 2;\nconst BAR = 3;\n");
  const previous = host.execOnMachine;
  let pcreAttempts = 0;
  host.execOnMachine = async (on, program, args) => {
    assert.equal(on, "mac-box");
    if (args.includes("-P")) {
      pcreAttempts++;
      return { code: 0, stdout: "\0exit=128\0", stderr: "fatal: cannot use Perl-compatible regexes when not compiled with USE_LIBPCRE\n" };
    }
    return exec(program, args, { cwd: root });
  };
  t.after(() => { host.execOnMachine = previous; });
  const whole = await searchProject({ cwd: root, on: "mac-box" }, { query: "foo", wholeWord: true });
  assert.equal(whole.count, 1);
  assert.equal(whole.groups[0].hits[0].line, 1);
  const regex = await searchProject({ cwd: root, on: "mac-box" }, { query: "foo|bar", regex: true, wholeWord: true });
  assert.deepEqual(regex.groups[0].hits.map(hit => hit.line), [1, 3]);
  assert.equal(pcreAttempts, 2);
});

test("the preview button and Ctrl+F find literal text throughout the open file and wrap in both directions", async t => {
  const root = project(t), cx = taskContext(), panel = new Files();
  const path = "кириллица.txt", first = "К[от].*", last = "к[ОТ].*";
  const text = "İ😀 " + first + "\r\n" + "x".repeat(400000) + "\r\n" + last;
  writeFileSync(join(root, path), text);
  writeFileSync(join(root, "другой.txt"), last);
  panel.init({}, cx); await cx.drain();
  t.after(() => panel.close());
  const buttons = () => renderButtons(panel, cx);
  const press = keystroke => {
    let handled = false;
    const eventCx = { ...cx, stop_propagation() { handled = true; } };
    const binding = host.bindings.find(b => b.keystroke === keystroke);
    const action = binding && renderHandlers(panel, cx, "on_action").get(binding.action);
    if (action) action({ action: binding.action }, eventCx);
    else renderHandlers(panel, cx, "on_key_down").get("files")?.({ key: keystroke, keystroke }, eventCx);
    return handled;
  };
  assert.equal(press("ctrl-f"), false);
  buttons().get("file-" + path)({}, cx); await cx.drain();
  assert.ok(!panel.code.value().includes(last));
  assert.equal(press("ctrl-shift-f"), false);
  buttons().get("files-find")({}, cx);
  const input = panel.find.query, selected = () => panel.code.selected_range();
  let focused;
  panel.code.focus = () => { focused = "preview"; };
  input.focus = () => { focused = "query"; };
  const start = text.indexOf(first), end = text.indexOf(last);
  input.set_value(first); input.emit("change", cx);
  assert.equal(panel.find.excerpt.matched, first);
  assert.deepEqual(selected(), { start, end: start + first.length });
  assert.equal(press("shift-enter"), true);
  assert.equal(focused, "preview");
  assert.deepEqual(selected(), { start: end, end: end + last.length });
  assert.equal(press("enter"), true);
  assert.equal(selected().start, start);
  buttons().get("find-next")({}, cx);
  assert.equal(selected().start, end);
  buttons().get("find-previous")({}, cx);
  assert.equal(selected().start, start);
  assert.equal(press("ctrl-f"), true);
  assert.equal(focused, "query");
  assert.deepEqual(input.selected_range(), { start: 0, end: first.length });
  input.set_value("missing"); input.emit("change", cx);
  assert.equal(selected().start, selected().end);
  assert.equal(buttons().has("find-next"), false);
  input.set_value(""); input.emit("change", cx); press("enter");
  assert.equal(press("escape"), true);
  assert.equal(panel.file, path);
  for (const chord of ["ctrl-f", "ctrl-а"]) {
    assert.equal(press(chord), true);
    buttons().get("find-close")({}, cx);
    assert.equal(panel.find, null);
  }
  assert.equal(press("ctrl-f"), true);
  buttons().get("files-back")({}, cx);
  buttons().get("file-другой.txt")({}, cx); await cx.drain();
  assert.equal(panel.find, null);
  assert.equal(panel.code.value(), last);
});

test("openFind clamps truncated preview selections and skips huge single-line prefills", async t => {
  const root = project(t), cx = taskContext(), panel = new Files();
  writeFileSync(join(root, "edge.txt"), "a".repeat(400001));
  panel.init({}, cx); await cx.drain();
  t.after(() => panel.close());
  renderButtons(panel, cx).get("file-edge.txt")({}, cx); await cx.drain();
  assert.equal(panel.code.value().length, 400002);
  panel.code.set_selected_range({ start: 0, end: 400002 });
  panel.openFind(cx);
  assert.equal(panel.code.value().length, 400001);
  assert.equal(panel.find.query.value(), "");
  assert.ok(panel.code.selected_range().end <= 400001);
});

test("the Files controls search, collapse results, select a match in the preview and return to the same query", async t => {
  const root = project(t), cx = taskContext(), panel = new Files();
  const path = "кириллица.txt", text = "a".repeat(400010) + "\r\n😀 Кот и кот\r\n";
  writeFileSync(join(root, path), text);
  panel.init({}, cx); await cx.drain();
  const buttons = () => renderButtons(panel, cx);
  buttons().get("files-search")({}, cx);
  const input = panel.search.query;
  input.set_value("кот"); input.emit("change", cx);
  input.set_value("Кот"); input.emit("submit", cx); await cx.drain();
  const list = () => { buttons(); return host.lists.get("file-search-results"); };
  assert.equal(panel.search.status(), "2 совпадения · 1 файл");
  selectLanguage("en");
  assert.equal(panel.search.status(), "2 matches · 1 file");
  selectLanguage("ru");
  assert.equal(list().count, 3);
  assert.equal(list().render({ start: 0, end: 3 }).length, 3);
  list().onItemClick(list().key(0), cx);
  assert.equal(list().count, 1);
  list().onItemClick(list().key(0), cx);
  list().onItemClick(list().key(2), cx); await cx.drain();
  assert.equal(panel.file, path);
  assert.deepEqual(panel.code.selected_range(), { start: text.lastIndexOf("кот"), end: text.lastIndexOf("кот") + 3 });
  buttons().get("files-find")({}, cx);
  assert.equal(panel.find.query.value(), "кот");
  buttons().get("find-close")({}, cx);
  assert.equal(panel.file, path);
  buttons().get("files-back")({}, cx);
  assert.equal(input.value(), "Кот");
  assert.equal(list().count, 3);
  buttons().get("search-matchCase")({}, cx); await cx.drain();
  assert.equal(list().count, 2);
  input.emit("submit", cx); await cx.drain();
  assert.equal(panel.file, path);
  buttons().get("files-back")({}, cx);
  buttons().get("search-clear")({}, cx);
  assert.equal(panel.search.result, null);
  buttons().get("files-back")({}, cx);
  assert.ok(buttons().has("file-" + path));
  openFileSearch();
  assert.deepEqual(host.commands.slice(-2).map(c => c.command), ["layout.select", "layout.show"]);
  buttons(); await cx.drain();
  assert.ok(panel.search.active);
  panel.close();
});

test("an SSH search reads just the matching excerpt of a file over the host preview limit", async t => {
  const root = project(t), folder = join(root, "сервер 'one'"), path = "-large [1].txt";
  mkdirSync(folder);
  writeFileSync(join(folder, path), "x".repeat(1 << 20) + "\n😀 needle\nnext line\n" + "\n".repeat(20) + "ещё 🐈 tail\n");
  writeFileSync(join(folder, "-large 1.txt"), "decoy tail\n");
  host.prefs.set("herdr-customs.ru-en.ssh-projects", [{ space: "s1", target: "test-host", folder: folder.replaceAll("\\", "/") }]);
  host.execSsh = args => {
    assert.equal(args.at(-2), "test-host");
    return exec("git", ["-c", "alias.herdr-test-ssh=!" + args.at(-1), "herdr-test-ssh"], { cwd: root });
  };
  t.after(() => { delete host.execSsh; });
  const panel = new Files(), cx = taskContext();
  panel.init({}, cx); await cx.drain();
  panel.search.open(cx);
  panel.search.query.set_value("needle"); panel.search.query.emit("submit", cx); await cx.drain();
  assert.equal(panel.search.result?.count, 1, panel.search.error);
  panel.search.query.emit("submit", cx); await cx.drain();
  assert.equal(panel.file, path);
  assert.equal(panel.hit.line, 2);
  assert.equal(panel.previewNote, "Showing an excerpt from the matched line.");
  assert.ok(panel.code.value().startsWith("😀 needle\nnext line\n"));
  assert.ok(!panel.code.value().includes("tail"));
  assert.deepEqual(panel.code.selected_range(), { start: 3, end: 9 });
  renderButtons(panel, cx).get("files-find")({}, cx);
  const input = panel.find.query;
  input.set_value("tail"); input.emit("change", cx); await cx.drain();
  assert.equal(panel.find.matches.length, 1, panel.find.error);
  assert.equal(panel.code.value(), "ещё 🐈 tail\n");
  assert.deepEqual(panel.code.selected_range(), { start: 7, end: 11 });
  input.set_value("next line"); input.emit("change", cx);
  renderButtons(panel, cx).get("files-back")({}, cx); await cx.drain();
  assert.equal(panel.file, null);
  assert.equal(panel.search.query.value(), "needle");
  panel.close();
});

test("late machine searches cannot overwrite newer results or follow the user into a different project", async t => {
  const root = project(t);
  writeFileSync(join(root, "old.txt"), "old");
  writeFileSync(join(root, "new.txt"), "new");
  host.space.machine = "builder";
  let started, finish;
  const previous = host.execOnMachine;
  host.execOnMachine = async (on, program, args) => {
    assert.equal(on, "builder");
    if (program === "sh") return { code: 0, stdout: ".\0", stderr: "" };
    if (args.includes("herdr-search") && args.includes("old")) {
      started.resolve();
      await finish.promise;
    }
    return exec(program, args, { cwd: root });
  };
  t.after(() => { host.execOnMachine = previous; finish?.resolve(); });
  const panel = new Files(), cx = taskContext(), slow = taskContext();
  panel.init({}, cx); await cx.drain();
  panel.search.open(cx);
  async function beginOld() {
    started = Promise.withResolvers(); finish = Promise.withResolvers();
    panel.search.query.set_value("old"); panel.search.query.emit("change", slow);
    await started.promise;
  }
  await beginOld();
  panel.search.query.set_value("new"); panel.search.query.emit("change", cx); await cx.drain();
  finish.resolve(); await slow.drain();
  assert.equal(panel.search.result.groups[0].path, "new.txt");
  await beginOld();
  host.space = { ...host.space, id: "s2", machine: null };
  renderButtons(panel, cx); await cx.drain();
  finish.resolve(); await slow.drain();
  assert.equal(panel.search.active, false);
  assert.equal(panel.search.query.value(), "");
  assert.equal(panel.search.result, null);
  panel.close();
});

for (const connection of ["local", "SSH"]) {
  test("Changes totals count new text, ignore binary lines and avoid double-counting staged paths (" + connection + ")", async t => {
    const root = project(t), cx = taskContext();
    await git(root, "init", "-q");
    const file = join(root, "both.txt");
    writeFileSync(file, "first\nsecond\n");
    await git(root, "add", ".");
    await git(root, "commit", "-qm", "base");
    writeFileSync(file, "first\nintermediate\n");
    await git(root, "add", "both.txt");
    writeFileSync(file, "first\nfinal\nextra\n");
    writeFileSync(join(root, "-new's [1].txt"), "one\n\nlast");
    writeFileSync(join(root, "zero.dat"), "");
    writeFileSync(join(root, "image.dat"), Buffer.from([0, 1, 2, 10]));
    if (connection === "SSH") {
      host.prefs.set("herdr-customs.ru-en.ssh-projects", [{ space: "s1", target: "test-host", folder: root.replaceAll("\\", "/") }]);
      host.execSsh = args => exec("git", ["-c", "alias.herdr-test-ssh=!" + args.at(-1), "herdr-test-ssh"], { cwd: root });
      t.after(() => { delete host.execSsh; });
    }
    const before = await git(root, "status", "--porcelain=v1", "-z");
    const panel = await changes(cx);
    t.after(() => panel.close());
    assert.equal(panel.worktree.count, 4);
    assert.deepEqual(panel.worktree.staged.totals, { add: 1, del: 1 });
    assert.deepEqual(panel.worktree.unstaged.totals, { add: 5, del: 1 });
    assert.deepEqual(panel.worktree.totals, { add: 5, del: 1 });
    assert.equal(panel.worktree.partial, false);
    assert.equal(await git(root, "status", "--porcelain=v1", "-z"), before);
    renderHandlers(panel, cx, "on_size_change").get("changes")({ width: 280, height: 600 }, cx);
    let text = renderText(panel, cx);
    assert.ok(text.includes("Всего") && text.includes("4 файла"));
    assert.equal(text.filter(item => item === "+5").length, 2, "both the group and the overall total stay visible");
    selectLanguage("en");
    text = renderText(panel, cx);
    assert.ok(text.includes("Total") && text.includes("4 files") && text.includes("−1"));
    panel.selectRow(panel.headHash, cx);
    await cx.drain();
    const commit = renderText(panel, cx);
    assert.ok(commit.includes("Total") && commit.includes("+2") && commit.includes("−0"));
  });
}

test("line totals cover the complete Git output even when the file list is capped", async t => {
  const root = project(t), cx = taskContext();
  await git(root, "init", "-q");
  const count = 1003;
  const previous = host.execOnMachine;
  t.after(() => { host.execOnMachine = previous; });
  host.space.machine = "builder";
  host.execOnMachine = (_on, program, args) => {
    if (args.includes("--porcelain=v1")) {
      return { code: 0, stdout: Array.from({ length: count }, (_, i) => "A  file" + i + "\0").join("") };
    }
    if (args.includes("--numstat")) {
      return { code: 0, stdout: Array.from({ length: count }, (_, i) => "2\t0\tfile" + i + "\0").join("") };
    }
    return exec(program, args, { cwd: root });
  };
  const panel = await changes(cx);
  t.after(() => panel.close());
  assert.equal(panel.worktree.staged.files.length, 1000);
  assert.equal(panel.worktree.count, count);
  assert.deepEqual(panel.worktree.staged.totals, { add: 2006, del: 0 });
  assert.deepEqual(panel.worktree.totals, { add: 2006, del: 0 });
});

test("a missing untracked count preserves Git controls and labels known lines as partial", async t => {
  const root = project(t), cx = taskContext();
  await git(root, "init", "-q");
  writeFileSync(join(root, "staged.txt"), "a\nb\n");
  await git(root, "add", ".");
  writeFileSync(join(root, "new.txt"), "new\n");
  const previous = host.execOnMachine;
  t.after(() => { host.execOnMachine = previous; });
  host.space.machine = "builder";
  host.execOnMachine = (_on, program, args) => args.includes("grep")
    ? { code: 128, stdout: "", stderr: "unavailable" } : exec(program, args, { cwd: root });
  const panel = await changes(cx);
  t.after(() => panel.close());
  assert.equal(panel.worktree.partial, true);
  assert.deepEqual(panel.worktree.totals, { add: 2, del: 0 });
  assert.ok(renderText(panel, cx).includes("Учтено"));
  assert.ok(renderButtons(panel, cx).has("index-unstaged-new.txt"));
});

test("before the first commit the net total counts the current file only once", async t => {
  const root = project(t), cx = taskContext();
  await git(root, "init", "-q");
  writeFileSync(join(root, "new.txt"), "a\nb\nc\n");
  await git(root, "add", ".");
  writeFileSync(join(root, "new.txt"), "a\n");
  writeFileSync(join(root, "ещё.txt"), "раз\nдва");
  const panel = await changes(cx);
  t.after(() => panel.close());
  assert.deepEqual(panel.worktree.staged.totals, { add: 3, del: 0 });
  assert.deepEqual(panel.worktree.unstaged.totals, { add: 2, del: 2 });
  assert.deepEqual(panel.worktree.totals, { add: 3, del: 0 });
});

test("working diff navigation retains its group, exposes signs, and gives the graph its previous height on exit", async t => {
  const root = project(t), cx = taskContext();
  await git(root, "init", "-q");
  for (const file of ["a.js", "b.js", "all-files"]) writeFileSync(join(root, file), "old\n");
  await git(root, "add", ".");
  await git(root, "commit", "-qm", "base");
  for (const file of ["a.js", "b.js", "all-files"]) writeFileSync(join(root, file), "new\n");
  await git(root, "add", "a.js");
  writeFileSync(join(root, "a.js"), "also unstaged\n");
  const panel = await changes(cx);
  t.after(() => panel.close());
  const buttons = () => renderButtons(panel, cx);
  const click = async id => { buttons().get(id)({}, cx); await cx.drain(); };
  assert.ok(buttons().has("index-unstaged-all-files") && buttons().has("index-unstaged-/all-files"));
  assert.ok(!buttons().has("publish-branch"), "a local repo without a remote cannot publish");
  await click("file-preview-unstaged-a.js");
  assert.deepEqual(panel.open, { path: "a.js", group: "unstaged" });
  assert.ok(panel.rows.some(row => row.kind === "+") && panel.rows.some(row => row.kind === "-"));
  assert.ok(!buttons().has("discard-all") && !buttons().has("changes-graph"));
  await click("prev-diff");
  assert.deepEqual(panel.open, { path: "b.js", group: "unstaged" });
  await click("next-diff");
  assert.deepEqual(panel.open, { path: "a.js", group: "unstaged" });
  await click("close-diff");
  assert.ok(buttons().has("changes-graph"));
  await click("toggle-graph");
  await click("file-preview-staged-a.js");
  assert.ok(!buttons().has("next-diff") && buttons().has("index-staged-a.js"));
  await click("close-diff");
  assert.ok(!buttons().has("changes-graph"));
  await click("toggle-graph");
  renderHandlers(panel, cx, "on_size_change").get("changes")({ width: 290, height: 360 }, cx);
  assert.ok(buttons().has("changes-graph"), "an explicit choice survives a resize");
});

test("commit drafts stay with their project across language, panel and folder switches", async t => {
  const root = project(t), cx = taskContext();
  await git(root, "init", "-q");
  writeFileSync(join(root, "sample.txt"), "new\n");
  const original = host.space;
  const panel = await changes(cx);
  panel.input.set_value("часть 1");
  panel.input.emit("change", cx);
  selectLanguage("en");
  assert.ok(renderText(panel, cx).includes("Commit"));
  assert.equal(panel.input.value(), "часть 1");
  host.space = { ...original, id: "another" };
  panel.render(cx); await cx.drain();
  assert.equal(panel.input.value(), "");
  panel.input.set_value("part 2");
  panel.input.emit("change", cx);
  panel.close();
  host.space = original;
  const restored = await changes(cx);
  t.after(() => restored.close());
  assert.equal(restored.input.value(), "часть 1");
  selectLanguage("ru");
  assert.ok(renderText(restored, cx).includes("Создать коммит"));
  assert.equal(restored.input.value(), "часть 1");
});

test("working files expose independent preview and stage buttons while commit files virtualize via on_item_click", async t => {
  const root = project(t), cx = taskContext();
  const panel = new Changes();
  panel.context = { key: JSON.stringify({ cwd: root, on: null, space: "s1" }) };
  panel.root = root;
  panel.selected = "__uncommitted__";
  panel.message = "";
  panel.commitFilesCache = new Map();
  panel.branches = [];
  panel.remotes = [];
  panel.commits = [];
  panel.graphRows = [];
  panel.input = { value: () => "", set_value: () => {} };
  panel.handle = { focus: () => {}, release: () => {} };
  panel.worktree = {
    count: 1, limited: false,
    staged: { count: 1, files: [{ path: "same.js", status: "M", add: 1, del: 0 }] },
    unstaged: { count: 1, files: [{ path: "same.js", status: "M", add: 2, del: 1 }] },
  };
  const actions = [];
  panel.pickFile = (file, group) => actions.push(["pick", group, file.path]);
  panel.updateIndex = (group, path) => actions.push(["index", group, path]);

  const buttons = renderButtons(panel, cx);
  assert.equal(host.lists.has("changes-list"), false);
  assert.equal(buttons.has("play-change-summary"), false);
  for (const id of ["file-preview-staged-same.js", "index-staged-same.js", "index-staged-all-files",
    "file-preview-unstaged-same.js", "index-unstaged-same.js", "index-unstaged-all-files"]) {
    assert.ok(buttons.has(id), "expected working file control " + id);
    buttons.get(id)({}, cx);
  }
  assert.deepEqual(actions, [
    ["pick", "staged", "same.js"], ["index", "staged", "same.js"], ["index", "staged", null],
    ["pick", "unstaged", "same.js"], ["index", "unstaged", "same.js"], ["index", "unstaged", null],
  ]);

  actions.length = 0;
  panel.selected = "abc123";
  panel.commits = [{ hash: "abc123", shortHash: "abc123", subject: "test", author: "dev" }];
  const commitFiles = Array.from({ length: 1000 }, (_, i) => ({ path: "f" + i, status: "M", add: 1, del: 0 }));
  panel.commitFilesCache.set("abc123", { files: commitFiles, limited: false });
  assert.equal(renderButtons(panel, cx).has("play-change-summary"), false);
  const commitList = host.lists.get("commit-files-list");
  assert.ok(commitList);
  assert.equal(commitList.count, 1000);
  assert.equal(commitList.key(42), "file-abc123-f42");
  assert.equal(commitList.render({ start: 40, end: 43 }).length, 3);
  commitList.onItemClick("file-abc123-f42", cx);
  assert.deepEqual(actions, [["pick", null, "f42"]]);
});

test("virtual list renderer rejects event handlers like gpui-shell", () => {
  v_virtual_list("bad-list", 1, 28, () => "k0", () => [div().id("row").on_click(() => {})]);
  assert.throws(() => host.lists.get("bad-list").render({ start: 0, end: 1 }), /on_click.*virtual list renderer/);
});

test("one pane snapshot supplies a hundred tabs", t => {
  project(t);
  host.space.tabs = Array.from({ length: 100 }, (_, i) => ({ id: "t" + i, name: "Shell", named: true, active: i === 0 }));
  host.panes = host.space.tabs.map(tab => ({ tab: tab.id, program: { shell: true } }));
  host.paneReads = 0;
  const tabs = new Tabs(); tabs.init(); tabs.render();
  assert.equal(host.paneReads, 1);
});

test("the plus menu applies saved Claude and AGY options and preserves discovered launch commands", async t => {
  project(t);
  host.appHomeDir = process.cwd();
  host.prefs.set("herdr-customs.ru-en.agent-options", {
    claude: { model: "sonnet", effort: "high", permission: "plan" },
    agy: { model: "gemini-4-neon", effort: "low", permission: "plan" },
  });
  const menu = new NewMenu(), actions = new Map(), cx = taskContext();
  menu.agents = [
    { key: "claude", name: "Claude Code", run: ["wrapper", "claude"] },
    { key: "antigravity", name: "Antigravity", run: ["custom-agy", "--profile", "work"] },
    { key: "codex", name: "Codex", run: ["codex", "--no-daemon"] },
    { key: "custom", name: "Custom", run: ["wrapper", "custom"] },
  ].map(agent => ({ ...agent, installed: true }));
  menu.row = (id, _icon, _title, action) => { actions.set(id, action); };
  menu.render();
  for (const agent of menu.agents) { actions.get(agent.key)(cx); await cx.drain(); }
  assert.deepEqual(host.commands.map(({ args }) => args.argv), [
    ["wrapper", "claude", "--model", "sonnet", "--effort", "high", "--permission-mode", "plan"],
    [...(process.platform === "win32" ? ["powershell.exe", "-NoLogo", "-NoProfile", "-File",
      host.appHomeDir + "/mods/herdr-ru-en/start-agent.ps1", "agy"] : []),
      "custom-agy", "--profile", "work", "--model", "gemini-4-neon-low", "--mode", "plan"],
    buildAgentArgs("codex"),
    ["wrapper", "custom"],
  ]);
});

test("the same tab header has one plus and no launcher strip for local, SSH, and Herdr machines", t => {
  const root = project(t), previous = host.layout;
  t.after(() => { host.layout = previous; });
  const layout = JSON.parse(readFileSync("layouts/herdr-ru-en.json", "utf8"));
  assert.ok(!JSON.stringify(layout).includes("agent-launchers"));
  host.layout = layout;
  const tabs = new Tabs();
  tabs.init();
  for (const kind of ["local", "ssh", "machine"]) {
    if (kind === "ssh") host.prefs.set("herdr-customs.ru-en.ssh-projects", [{ space: host.space.id, target: "demo", folder: "/demo" }]);
    if (kind === "machine") host.space.machine = "box";
    assert.ok(renderButtons(tabs).has("tab-new"), kind);
    assert.ok(!host.commands.some(cmd => cmd.args?.id === "agent-launchers"), kind);
  }
  assert.ok(host.prefs.get("herdr-customs.ru-en.workspace-history").some(p => p.folder === root));
  tabs.close();
});

test("Server exists only with the project controls, including narrow sidebars", t => {
  project(t);
  host.space.name = "Demo";
  const old = [host.layout, host.props, host.openOverlay];
  t.after(() => { [host.layout, host.props, host.openOverlay] = old; });
  let opened;
  host.openOverlay = spec => { opened = spec; };
  const sidebar = { id: "sidebar", size: { px: 268 } };
  host.layout = { children: [sidebar] };
  const cx = taskContext(), spaces = new Spaces();
  spaces.init({}, cx);
  for (const width of [268, 44]) {
    sidebar.size.px = width;
    const controls = renderButtons(spaces, cx);
    assert.ok(controls.has("space-new"));
    controls.get("choose-server")({}, cx);
    assert.equal(opened?.props.part, "servers");
    const menu = new NewMenu(); menu.agents = [];
    assert.ok(!renderButtons(menu, cx).has("choose-server"));
    host.props = { footer: true };
    const footer = renderButtons(new WorkspaceChrome(), cx);
    assert.ok(!footer.has("machine"));
    assert.ok(footer.has("history") && footer.has("settings"));
    host.props = null;
  }
  assert.deepEqual(host.commands, [], "opening a dialog must not connect");
  spaces.close();
});

test("plus uses the same discovered catalog on local and SSH workspaces, with Core scoped to its machine", async t => {
  project(t);
  const old = host.knownAgents;
  t.after(() => { host.knownAgents = old; });
  const scope = [];
  host.knownAgents = ({ on }) => {
    scope.push(on ?? "local");
    return [
      { key: "antigravity", name: "Antigravity", run: ["wrapper", "agy"], installed: true },
      { key: "agy", name: "AGY duplicate", run: ["duplicate"], installed: true },
      { key: "copilot", name: "Copilot", run: ["copilot"], installed: true },
    ];
  };
  for (const kind of ["local", "ssh", "machine"]) {
    if (kind === "ssh") host.prefs.set("herdr-customs.ru-en.ssh-projects", [{ space: host.space.id, target: "demo", folder: "/demo" }]);
    if (kind === "machine") host.space.machine = "box";
    const menu = new NewMenu(), cx = taskContext();
    menu.init({}, cx);
    await cx.drain();
    const controls = renderButtons(menu, cx);
    assert.ok(controls.has("antigravity"), kind);
    assert.ok(!controls.has("agy"), kind);
    assert.ok(controls.has("copilot"), kind);
    assert.equal(controls.has("codex"), kind !== "machine", kind);
    if (kind === "machine") {
      controls.get("antigravity")({}, cx);
      await cx.drain();
      const launch = host.commands.findLast(cmd => cmd.command === "tab.new");
      assert.deepEqual(launch?.args?.argv?.slice(0, 2), ["wrapper", "agy"]);
    }
    menu.close();
  }
  assert.deepEqual(scope, ["local", "local", "box"]);
});

test("a stale plus menu cannot launch a command discovered on another machine", async t => {
  project(t);
  const old = host.knownAgents;
  t.after(() => { host.knownAgents = old; });
  host.space.machine = "box";
  host.knownAgents = () => [{ key: "copilot", name: "Copilot", run: ["remote-wrapper"], installed: true }];
  const menu = new NewMenu(), cx = taskContext(); menu.init({}, cx); await cx.drain();
  const launch = renderButtons(menu, cx).get("copilot");
  assert.ok(launch);
  host.space = { ...host.space, id: "local", machine: undefined };
  launch({}, cx);
  await cx.drain();
  assert.ok(!host.commands.some(cmd => cmd.command === "tab.new"));
  assert.ok(!renderButtons(menu, cx).has("copilot"));
});

test("plus exposes local presets and opens Codex options without starting a terminal", t => {
  project(t);
  const oldOverlay = host.openOverlay;
  t.after(() => { host.openOverlay = oldOverlay; });
  let opened;
  host.openOverlay = spec => { opened = spec; };
  const menu = new NewMenu();
  menu.agents = [];
  const cx = taskContext(), buttons = renderButtons(menu, cx);
  for (const id of ["codex", "agy", "deepseek", "claude"]) assert.ok(buttons.has(id), id);
  const labels = renderText(menu, cx).join(" ");
  assert.match(labels, /Astra/i);
  assert.match(labels, /макс|max/i);
  buttons.get("options-codex")({}, cx);
  assert.equal(opened?.props.part, "agentOptions");
  assert.equal(opened?.props.agent, "codex");
  assert.equal(opened?.props.fromLaunch, true);
  assert.deepEqual(host.commands, []);
});

test("Launch → options → Back returns to the same menu and preserves settings and the discovered command", async t => {
  project(t);
  host.space.machine = "builder";
  const old = host.openOverlay;
  t.after(() => { host.openOverlay = old; });
  let opened;
  host.openOverlay = spec => { opened = spec; };
  const cx = taskContext(), tabs = new Tabs();
  tabs.init();
  assert.match(renderText(tabs, cx).join(" "), /Запуск|Launch/);
  renderButtons(tabs, cx).get("tab-new")({}, cx);
  assert.equal(opened?.props.part, "newMenu");
  const menu = new NewMenu();
  menu.agents = [{ key: "codex", name: "Codex", run: ["machine-wrapper", "codex"], installed: true }];
  renderButtons(menu, cx).get("options-codex")({}, cx);
  const options = new AgentOptionsPopup();
  options.init({ ...opened.props, overlay: "agent-options-test" }, cx);
  const buttons = renderButtons(options, cx);
  buttons.get("opt-codex-effort-high")({}, cx);
  buttons.get("opt-back-launch")({}, cx);
  assert.equal(host.closedOverlays.at(-1), "agent-options-test");
  assert.equal(opened?.props.part, "newMenu");
  assert.equal(host.prefs.get("herdr-customs.ru-en.agent-options").codex.effort, "high");
  assert.deepEqual(host.commands, []);
  buttons.get("opt-launch")({}, cx);
  await cx.drain();
  const launch = host.commands.findLast(cmd => cmd.command === "tab.new");
  assert.deepEqual(launch?.args?.argv?.slice(0, 2), ["machine-wrapper", "codex"]);
  const count = host.commands.length;
  host.space = { ...host.space, id: "other", machine: undefined };
  buttons.get("opt-launch")({}, cx);
  await cx.drain();
  assert.equal(host.commands.length, count);
  assert.equal(opened?.props.part, "newMenu");
});

test("plus requires exact per-project SSH consent for clicks and shortcuts", async t => {
  project(t);
  const sshKey = "herdr-customs.ru-en.ssh-projects";
  const other = { space: "s2", target: "other", folder: "/demo" };
  host.prefs.set(sshKey, [{ space: host.space.id, target: "demo", folder: "/demo", allowAgentSsh: "false" }, other]);
  const menu = new NewMenu(); menu.agents = [];
  const cx = taskContext();
  renderButtons(menu, cx).get("codex")({}, cx);
  renderHandlers(menu, cx, "on_key_down").get("new-menu")({ key: "1", modifiers: {} }, cx);
  await cx.drain();
  assert.ok(!host.commands.some(entry => entry.command === "tab.new"));
  assert.equal(host.notifications.length, 2);
  renderHandlers(menu, cx, "on_change").get("allow-ssh-agents")(true, cx);
  assert.equal(host.prefs.get(sshKey)[0].allowAgentSsh, true);
  assert.deepEqual(host.prefs.get(sshKey)[1], other);
  assert.ok(!host.commands.some(entry => entry.command === "tab.new"), "granting access must not launch automatically");
});

test("AGY on a connected Herdr machine uses the machine's own command", async t => {
  project(t);
  host.space.machine = "server";
  const cx = taskContext();
  startAgent("agy", false, cx);
  await cx.drain();
  assert.deepEqual(host.commands[0].args.argv, ["agy", "--model", "gemini-4-neon-xhigh"]);
  assert.deepEqual(await prepareAgentLaunchArgs("agy", ["agy"], "task", { local: false }),
    ["agy", "--prompt-interactive", "task"]);
});

test("AGY encodes effort once, in the model variant or the standalone flag", () => {
  const opusEfforts = agentEffortsForModel("agy", "claude-opus-5-5").map(e => e.id);
  assert.deepEqual(opusEfforts, ["default", "low", "medium", "high"]);
  const neonEfforts = agentEffortsForModel("agy", "gemini-4-neon").map(e => e.id);
  assert.deepEqual(neonEfforts, ["default", "low", "medium", "high", "xhigh"]);
  assert.deepEqual(buildAgentArgs("agy", { model: "gemini-4-neon", effort: "high" }),
    ["agy", "--model", "gemini-4-neon-high"]);
  assert.deepEqual(buildAgentArgs("agy", { model: "claude-opus-5-5", effort: "low" }),
    ["agy", "--model", "claude-opus-5-5-low"]);
  assert.deepEqual(buildAgentArgs("agy", { model: "default", effort: "high" }),
    ["agy", "--effort", "high"]);
  // Stale/unsupported effort ("max") must normalize to default, not emit mismatched --effort max.
  const args = buildAgentArgs("agy", { model: "claude-opus-5-5", effort: "max", permission: "default" });
  assert.deepEqual(args, ["agy", "--model", "claude-opus-5-5-medium"]);
});

test("AgentOptionsPopup passes its overlay id to closeOverlay and releases focus handle on close", t => {
  project(t);
  let released = false;
  const cx = { ...taskContext(), focus_handle: () => ({ focus() {}, release() { released = true; } }) };
  const popup = new AgentOptionsPopup();
  popup.init({ agent: "agy", overlay: "ov-42" }, cx);
  popup.dismiss();
  popup.close();
  assert.deepEqual(host.closedOverlays, ["ov-42"]);
  assert.equal(released, true);
});

function clickOrchestration(form, cx, id) {
  const click = renderButtons(form).get(id);
  assert.ok(click, "expected orchestration control " + id);
  click({}, cx);
}

function latestOrchestrationLaunch() {
  const command = host.commands.findLast(event => event.command === "tab.new");
  assert.ok(command, "expected a team tab to open");
  const { argv } = command.args;
  const file = argv.indexOf("-LaunchFile");
  const prompt = file < 0 ? argv.at(-1) : JSON.parse(readFileSync(argv[file + 1], "utf8")).args.at(-1);
  const marker = "Run configuration: ";
  const start = prompt.indexOf(marker);
  assert.notEqual(start, -1);
  return { argv, plan: JSON.parse(prompt.slice(start + marker.length)) };
}

function launchedAgent() {
  const { argv } = host.commands.findLast(event => event.command === "tab.new").args;
  const index = argv.indexOf("-LaunchFile");
  const payload = index < 0 ? { command: argv[0], args: argv.slice(1) } : JSON.parse(readFileSync(argv[index + 1], "utf8"));
  return { ...payload, receipt: terminalReceipt({ argv }) };
}

test("the context panel finds nested instruction files, previews them and remembers edits per project and agent", async t => {
  const root = project(t), folder = join(root, "sub folder");
  const relative = ".agents/skills/навык [1]/SKILL.md";
  mkdirSync(dirname(join(folder, relative)), { recursive: true });
  writeFileSync(join(folder, relative), "Первая строка\nSecond line");
  writeFileSync(join(folder, "AGENTS.MD"), "Instructions");
  writeFileSync(join(root, "AGENTS.md"), "Parent");
  mkdirSync(join(folder, "node_modules"));
  writeFileSync(join(folder, "node_modules", "SKILL.md"), "Dependency");
  const location = { folder, machine: null, target: null };
  const skill = { source: "project", path: relative };
  const paths = async () => (await discoverFiles(location, "project")).map(file => file.path);
  assert.deepEqual(await paths(), [relative, "AGENTS.MD"]);
  await git(root, "init", "-q");
  assert.deepEqual(await paths(), [relative, "AGENTS.MD"]);

  host.space.folder = folder;
  // Use a simulated Herdr machine for the panel's second (profile) scan.
  host.space.machine = "builder";
  t.mock.method(host, "execOnMachine", (on, program, args) => {
    assert.equal(on, "builder");
    return args[1].includes("CODEX_HOME") ? { code: 0, stdout: "", stderr: "" } : exec(program, args, { cwd: folder });
  });
  host.readOnMachine = async (on, path) => {
    assert.equal(on, "builder");
    return readFileSync(path, "utf8");
  };
  t.after(() => { delete host.readOnMachine; });
  const cx = taskContext(), panel = new ContextPanel();
  panel.init({}); panel.render(cx); await cx.drain();
  assert.deepEqual(panel.errors, {});
  const toggle = () => renderHandlers(panel, cx, "on_change").get("context-file-" + fileKey(skill));
  toggle()(true, cx);
  const remote = contextProject();
  assert.deepEqual(selectedFiles(remote, "codex"), [skill]);
  assert.deepEqual(selectedFiles(location, "codex"), []);
  renderButtons(panel, cx).get("context-agent-claude")({}, cx);
  toggle()(true, cx); toggle()(false, cx);
  assert.deepEqual(selectedFiles(remote, "claude"), []);
  assert.deepEqual(selectedFiles(remote, "codex"), [skill]);
  renderButtons(panel, cx).get("context-preview-" + fileKey(skill))({}, cx); await cx.drain();
  assert.equal(panel.editor.value(), "Первая строка\nSecond line");
  renderButtons(panel, cx).get("context-back")({}, cx);
  panel.filter.set_value("unmatched");
  assert.equal(toggle(), undefined);
  const outside = join(root, "AGENTS.md");
  panel.filter.set_value(outside);
  renderButtons(panel, cx).get("context-add-path")({}, cx); await cx.drain();
  assert.deepEqual(selectedFiles(remote, "claude"), [{ source: "user", path: outside }]);
  panel.close();
});

test("all four launchers hand off only their selected files and retain each tab's launch context", async t => {
  const folder = project(t), cx = taskContext(), location = contextProject();
  host.appHomeDir = folder;
  const rules = { source: "project", path: "AGENTS.md" }, skill = { source: "project", path: "SKILL.md" };
  writeFileSync(join(folder, rules.path), 'Следуй "правилам" & проверяй | пути');
  writeFileSync(join(folder, skill.path), "use this skill");
  for (const id of ["codex", "agy", "deepseek", "claude"]) {
    selectFile(location, id, rules, true);
    startAgent(id, false, cx); await cx.drain();
    const first = launchedAgent();
    assert.ok(first.receipt, id);
    assert.ok(first.args.at(-1).includes(JSON.stringify(readFileSync(join(folder, rules.path), "utf8"))), id);
    assert.ok(!first.args.at(-1).includes("use this skill"));
    if (id !== "deepseek") assert.equal(first.args.at(-2), id === "agy" ? "--prompt-interactive" : "--");
    else if (process.platform === "win32") assert.equal(first.args.at(-2), "-InitialPrompt");
    selectFile(location, id, rules, false); selectFile(location, id, skill, true);
    startAgent(id, false, cx); await cx.drain();
    const second = launchedAgent();
    assert.ok(second.args.at(-1).includes("use this skill"));
    assert.notEqual(first.receipt.id, second.receipt.id);
    assert.deepEqual(contextHistory(location, id, { receipt: first.receipt })[0].files, [rules]);
    assert.deepEqual(contextHistory(location, id, { receipt: second.receipt })[0].files, [skill]);
    assert.deepEqual(contextHistory(location, id, { key: "another terminal" }), []);
  }
  unlinkSync(join(folder, skill.path));
  const before = host.commands.length;
  startAgent("agy", false, cx); await cx.drain();
  assert.equal(host.commands.length, before);
  assert.match(host.notifications.at(-1).body, /SKILL\.md/);
  writeFileSync(join(folder, skill.path), "x".repeat((1 << 20) + 1));
  startAgent("agy", false, cx); await cx.drain();
  assert.equal(host.commands.length, before + 1);
  const large = launchedAgent().args.at(-1);
  assert.ok(large.includes("SKILL.md") && !large.includes('"text":') && large.length < 2000);
  selectFile(location, "agy", skill, false);
  startAgent("agy", false, cx); await cx.drain();
  assert.deepEqual(host.commands.at(-1).args.argv, interactiveAgentArgs("agy",
    ["agy", "--model", "gemini-4-neon-xhigh"]));
  assert.deepEqual(contextHistory(location, "agy")[0].files, []);
});

test("SSH context follows the project host and rechecks access after the read", async t => {
  const root = project(t), cx = taskContext(), folder = "/srv/проект 'A'";
  host.appHomeDir = root;
  const key = "herdr-customs.ru-en.ssh-projects", ssh = { space: "s1", target: "test-host", folder, allowAgentSsh: true };
  host.prefs.set(key, [ssh]);
  const rules = { source: "project", path: "AGENTS.md" };
  selectFile(contextProject(), "codex", rules, true);
  let revoke = false;
  host.execSsh = async args => {
    assert.equal(args.at(-2), "test-host");
    assert.ok(args.at(-1).includes("/AGENTS.md"));
    if (revoke) host.prefs.set(key, [{ ...ssh, allowAgentSsh: false }]);
    return { code: 0, stdout: "herdr-ssh-output\0от сервера", stderr: "" };
  };
  t.after(() => { delete host.execSsh; });
  startAgent("codex", false, cx); await cx.drain();
  const { args } = launchedAgent();
  assert.ok(args.at(-1).includes("от сервера"));
  assert.ok(args.at(-1).includes("test-host"));
  assert.ok(args.includes("permissions.herdr-ssh.network.enabled=true"));
  revoke = true;
  const before = host.commands.length;
  startAgent("codex", false, cx); await cx.drain();
  assert.equal(host.commands.length, before);
  assert.match(host.notifications.at(-1).body, /SSH/);
  if (process.platform === "win32") assert.equal(readdirSync(root).filter(name => name.startsWith(".herdr-launch-")).length, 1);
});

test("team context resolves files once across roles and distinguishes sessions on the project machine", async t => {
  project(t);
  const cx = taskContext(), folder = "/work/context";
  host.space.machine = "builder"; host.space.folder = folder;
  host.appHomeDir = process.cwd();
  const calls = [];
  host.readOnMachine = async (on, path) => {
    calls.push([on, path]);
    return path.endsWith("SKILL.md") ? "PRIVATE REVIEWER TEXT" : "server rules";
  };
  t.after(() => { delete host.readOnMachine; });
  const location = contextProject(), rules = { source: "project", path: "AGENTS.md" };
  const skill = { source: "user", path: "/remote/skills/special/SKILL.md" };
  for (const id of ["codex", "agy"]) selectFile(location, id, rules, true);
  selectFile(location, "agy", skill, true);
  const form = new Orchestration();
  form.init({ ...location, space: "s1" });
  form.task.set_value("run with role context");
  clickOrchestration(form, cx, "review-rounds-2"); clickOrchestration(form, cx, "review-2-codex");
  clickOrchestration(form, cx, "orch-driver-agent");
  form.launch(cx); await cx.drain();
  assert.equal(form.error, "");
  const { plan, argv } = latestOrchestrationLaunch();
  assert.doesNotMatch(argv.at(-1), /PRIVATE REVIEWER TEXT/);
  assert.deepEqual(calls, [["builder", folder + "/AGENTS.md"], ["builder", skill.path]]);
  assert.deepEqual(plan.context.byAgent, { codex: [0], agy: [0, 1] });
  assert.deepEqual(plan.context.files, [
    { path: folder + "/AGENTS.md", location: "agent machine", text: "server rules" },
    { path: skill.path, location: "agent machine" },
  ]);
  const lead = contextHistory(location, "codex", { receipt: terminalReceipt({ argv }) });
  assert.deepEqual(lead[0].files, [bundledFile("herdr-orchestration"), bundledFile("herdr-developer"), rules]);
  const review = contextHistory(location, "codex", { receipt: { id: plan.contextRun, role: "review-2" } });
  assert.deepEqual(review[0].files, [bundledFile("herdr-reviewer"), rules]);
  assert.equal(review.length, 1);
});

test("a remote team receives its selected Herdr rules while helper-only files stay private", async t => {
  project(t);
  const cx = taskContext(), panel = new ContextPanel();
  host.appHomeDir = process.cwd();
  Object.assign(host.space, { folder: "/srv/code", machine: "builder" });
  const location = contextProject();
  const general = bundledFile("software-engineering"), python = bundledFile("python-anti-patterns");
  const privateFile = { source: "project", path: "review/SKILL.md" };
  t.mock.method(host, "execOnMachine", () => ({ code: 0, stdout: "", stderr: "" }));
  host.readOnMachine = async (on, path) => {
    assert.deepEqual([on, path], ["builder", "/srv/code/review/SKILL.md"]);
    return "Private review checklist";
  };
  const previous = host.openOverlay;
  t.after(() => { delete host.readOnMachine; host.openOverlay = previous; panel.close(); });
  panel.init({ project: location, team: true, agent: "agy" });
  panel.render(cx); await cx.drain();
  const inputs = renderHandlers(panel, cx, "on_change");
  assert.ok(!inputs.has("context-file-" + fileKey(bundledFile("herdr-developer"))));
  inputs.get("context-file-" + fileKey(python))(true, cx);
  selectFile(location, "agy", privateFile, true);
  selectFile(location, "codex", general, true);
  const form = new Orchestration();
  form.init({ ...location, space: "s1" });
  form.task.set_value("Check Python startup");
  let config;
  host.openOverlay = spec => { config = spec.props.config; };
  form.launch(cx); await cx.drain();
  assert.equal(form.error, "");
  const { managedPrompt } = await import("../mods/herdr-ru-en/pipeline-engine.js");
  const implement = managedPrompt(config, config.roles[0], "implement", { initial: true }, "dev");
  const review = managedPrompt(config, config.roles[1], "review", { initial: true }, "rev");
  assert.match(implement, /name: software-engineering/);
  assert.doesNotMatch(implement, /name: python-anti-patterns|Private review checklist/);
  assert.match(review, /name: python-anti-patterns/);
  assert.match(review, /Private review checklist/);
  assert.doesNotMatch(review, /name: software-engineering|name: herdr-developer/);

  form.managed = false;
  form.launch(cx); await cx.drain();
  assert.equal(form.error, "");
  const { plan } = latestOrchestrationLaunch();
  assert.deepEqual(plan.context.byAgent, { codex: [0], agy: [1, 2] });
  const [, rule, privateEntry] = plan.context.files;
  assert.equal(rule.location, "Herdr workstation");
  assert.equal(rule.text, readFileSync(join(host.appHomeDir, "mods", "herdr-ru-en", "skills", python.path), "utf8"));
  assert.deepEqual(privateEntry, { path: "/srv/code/review/SKILL.md", location: "agent machine" });
  assert.doesNotMatch(launchedAgent().args.at(-1), /Private review checklist/);
});

test("the lead can route helper paths without receiving private reviewer or tester text over SSH", async t => {
  const root = project(t), cx = taskContext(), folder = "/work/project";
  host.appHomeDir = root;
  const skills = join("mods", "herdr-ru-en", "skills");
  cpSync(join(process.cwd(), skills), join(root, skills), { recursive: true });
  host.prefs.set("herdr-customs.ru-en.ssh-projects", [{ space: "s1", target: "test-host", folder, allowAgentSsh: true }]);
  const location = contextProject();
  const review = { source: "project", path: "review/AGENTS.md" };
  const testRules = { source: "user", path: join(root, "SKILL.md") };
  writeFileSync(testRules.path, "PRIVATE TESTER TEXT");
  host.execSsh = async () => ({ code: 0, stdout: "herdr-ssh-output\0PRIVATE REVIEWER TEXT" });
  t.after(() => { delete host.execSsh; });
  selectFile(location, "agy", review, true);
  selectFile(location, "claude", testRules, true);
  const form = new Orchestration();
  form.init({ ...location, space: "s1" });
  form.managed = false;
  form.tester.agent = "claude";
  form.task.set_value("Review and test");
  form.launch(cx); await cx.drain();
  assert.equal(form.error, "");
  const { plan } = latestOrchestrationLaunch();
  assert.doesNotMatch(launchedAgent().args.at(-1), /PRIVATE (REVIEWER|TESTER) TEXT/);
  assert.deepEqual(plan.context.byAgent, { agy: [0], claude: [1] });
  assert.deepEqual(plan.context.files, [
    { path: folder + "/" + review.path, location: "SSH project" },
    { path: testRules.path, location: "agent machine" },
  ]);
  assert.deepEqual(contextHistory(location, "agy")[0].files, [bundledFile("herdr-reviewer"), review]);
  assert.deepEqual(contextHistory(location, "claude")[0].files, [bundledFile("herdr-tester"), testRules]);
});

test("both drivers assign role skills once even with project, personal and renamed copies", async t => {
  const folder = project(t), cx = taskContext(), projectInfo = contextProject();
  const skills = "mods/herdr-ru-en/skills";
  host.appHomeDir = folder;
  cpSync(join(process.cwd(), skills), join(folder, skills), { recursive: true });
  const files = [
    bundledFile("herdr-orchestration"),
    { source: "project", path: skills + "/herdr-developer/SKILL.md" },
    { source: "user", path: join(folder, skills, "herdr-tester", "SKILL.md") },
    { source: "project", path: "copy/SKILL.md" },
    { source: "project", path: "AGENTS.md" },
    { source: "project", path: "custom/SKILL.md" },
  ];
  for (const dir of ["copy", "custom"]) mkdirSync(join(folder, dir));
  writeFileSync(join(folder, "copy/SKILL.md"), "\uFEFF---\r\nname: 'herdr-developer'\r\ndescription: developer\r\n---\r\nWRONG ROLE");
  writeFileSync(join(folder, "AGENTS.md"), "Shared project rules");
  writeFileSync(join(folder, "custom/SKILL.md"), "---\nname: custom\n---\nCustom guidance mentions herdr-developer");
  for (const file of files) selectFile(projectInfo, "codex", file, true);
  let config;
  const previous = host.openOverlay;
  host.openOverlay = spec => { config = spec.props.config; };
  t.after(() => { host.openOverlay = previous; });
  const form = new Orchestration();
  form.init({ ...projectInfo, space: "s1" });
  form.reviewStages[0].agent = "codex";
  form.task.set_value("Review only");
  for (const managed of [true, false]) {
    form.managed = managed;
    form.launch(cx); await cx.drain();
    assert.equal(form.error, "");
    const run = managed ? config : latestOrchestrationLaunch().plan;
    assert.deepEqual(run.context.byAgent, { codex: [0, 1] });
    assert.deepEqual(run.context.files.map(row => row.text), [
      "Shared project rules", "---\nname: custom\n---\nCustom guidance mentions herdr-developer",
    ]);
    if (managed) {
      assert.deepEqual(run.selection.codex, files.slice(-2));
      const { managedPrompt } = await import("../mods/herdr-ru-en/pipeline-engine.js");
      const prompt = managedPrompt(run, run.roles[1], "review", { initial: true }, "review1");
      assert.match(prompt, /name: herdr-reviewer/);
      assert.doesNotMatch(prompt, /WRONG ROLE|name: herdr-(developer|tester|orchestration)/);
    } else {
      const rows = contextHistory(projectInfo, "codex");
      assert.deepEqual(rows[1].files, [bundledFile("herdr-reviewer"), ...files.slice(-2)]);
    }
  }
  assert.deepEqual(selectedFiles(projectInfo, "codex"), files);
  startAgent("codex", false, cx); await cx.drain();
  assert.deepEqual(contextHistory(projectInfo, "codex")[0].files, files);
});

test("adding context to an open chat targets the reported idle agent and records successful sends", async t => {
  const root = project(t), cx = taskContext(), panel = new ContextPanel();
  host.space.tabs = [{ id: "tab1", name: "Claude", active: true }];
  host.focusedState = { space: "s1", tab: "tab1", terminal: "t1" };
  host.terminalsList = [{ address: "t1", created_ms: 123 }];
  const report = { address: "t1", space: "s1", tab: "tab1", program: { key: "claude" }, status: "blocked" };
  host.agentList = [report];
  const rules = { source: "project", path: "AGENTS.md" };
  writeFileSync(join(root, rules.path), "chat instructions");
  selectFile(contextProject(), "claude", rules, true);
  const sent = [];
  host.hc = async args => { sent.push(args); return { code: 0 }; };
  t.after(() => { delete host.hc; });
  panel.init({});
  const buttons = () => renderButtons(panel, cx);
  assert.ok(!buttons().has("context-send"));
  report.status = "idle";
  const send = buttons().get("context-send");
  send({}, cx);
  host.focusedState.terminal = "some-other-terminal";
  await cx.drain();
  assert.equal(sent.length, 0);
  host.focusedState.terminal = "t1";
  buttons().get("context-send")({}, cx); await cx.drain();
  assert.deepEqual(sent[0].slice(0, -1), ["send", "--if", "idle", "--", "t1"]);
  assert.ok(sent[0].at(-1).includes("chat instructions"));
  assert.deepEqual(contextHistory(contextProject(), "claude", { key: '["t1",123]' })[0].files, [rules]);
  assert.deepEqual(contextHistory(contextProject(), "claude", { key: '["t2",123]' }), []);
  panel.close();
});

test("adding context to a live reviewer keeps the assigned role and the ordinary launch selection", async t => {
  const root = project(t), cx = taskContext(), panel = new ContextPanel();
  host.space.tabs = [{ id: "tab1", name: "Codex", active: true }];
  host.focusedState = { space: "s1", tab: "tab1", terminal: "t1" };
  host.terminalsList = [{ address: "t1", created_ms: 123, argv: ["codex", "--", "Herdr: herdr-ctx-abc-def.review-1"] }];
  host.agentList = [{ address: "t1", space: "s1", tab: "tab1", program: { key: "codex" }, status: "idle" }];
  const rules = { source: "project", path: "AGENTS.md" };
  const skill = { source: "project", path: "mods\\herdr-ru-en\\skills\\HERDR-DEVELOPER\\SKILL.md" };
  writeFileSync(join(root, rules.path), "Team instructions");
  const location = contextProject();
  selectFile(location, "codex", skill, true);
  const sent = [];
  host.hc = async args => { sent.push(args.at(-1)); return { code: 0 }; };
  t.after(() => { delete host.hc; });
  panel.init({});
  assert.equal(renderButtons(panel, cx).has("context-send"), false);
  selectFile(location, "codex", rules, true);
  renderButtons(panel, cx).get("context-send")({}, cx); await cx.drain();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Team instructions[\s\S]*Keep your assigned role/);
  assert.doesNotMatch(sent[0], /HERDR-DEVELOPER/);
  assert.deepEqual(contextHistory(location, "codex", { key: '["t1",123]' })[0].files, [rules]);
  assert.deepEqual(selectedFiles(location, "codex"), [skill, rules]);
  panel.close();
});

test("duplicate button IDs fail within a render and can be reused on the next render", () => {
  const button = () => Button.new("round").on_click(() => {});
  assert.throws(() => renderButtons({ render() { button(); button(); } }), /Duplicate button ID.*round/);
  assert.ok(renderButtons({ render: button }).has("round"));
  assert.ok(renderButtons({ render: button }).has("round"));
});

test("consensus keeps a per-run PR boundary, supports saved teams and falls back to sequential with one reviewer", t => {
  const folder = project(t), cx = taskContext(), form = new Orchestration();
  form.init({ folder });
  const click = id => clickOrchestration(form, cx, id);
  assert.equal(renderButtons(form).has("orch-consensus"), false);
  click("review-rounds-3");
  click("orch-consensus");
  form.prScope.set_value("PR-1742");
  click("orch-pipelines");
  form.library.name.set_value("Review");
  click("pipeline-save");
  assert.equal(savedPipelines()[0].settings.reviewStrategy, "consensus");
  click("pipeline-quick");
  click("orch-pipelines");
  click("pipeline-saved-0");
  assert.equal(form.reviewStrategy, "consensus");
  assert.equal(form.prScope.value(), "PR-1742");
  form.close();
  assert.doesNotMatch(JSON.stringify([...host.prefs]), /PR-1742/);

  const restored = new Orchestration();
  restored.init({ folder });
  assert.equal(restored.reviewStrategy, "consensus");
  assert.equal(restored.prScope.value(), "");
  clickOrchestration(restored, cx, "review-rounds-1");
  assert.equal(restored.reviewStrategy, "sequential");
  clickOrchestration(restored, cx, "review-rounds-2");
  clickOrchestration(restored, cx, "orch-consensus");
  clickOrchestration(restored, cx, "orch-remove-review-1");
  assert.equal(restored.reviewStrategy, "sequential");
  restored.close();
});

for (const [preset, clients] of [["consensus", ["codex", "agy"]], ["parallel", ["agy", "claude", "codex"]]]) {
  test(preset + " review opens only independent reviewers with a shared scope and no developer or tester skills", async t => {
    const folder = project(t), cx = taskContext(), form = new Orchestration();
    host.appHomeDir = folder;
    const skill = join("mods", "herdr-ru-en", "skills", "herdr-reviewer", "SKILL.md");
    cpSync(join(process.cwd(), skill), join(folder, skill));
    host.prefs.set("herdr-customs.ru-en.agent-options", Object.fromEntries(clients.map(id => [id, { permission: "full" }])));
    let overlay;
    const previous = host.openOverlay;
    host.openOverlay = spec => { overlay = spec.props; };
    t.after(() => { host.openOverlay = previous; });
    form.init({ folder, space: "s1" });
    const click = id => clickOrchestration(form, cx, id);
    click("orch-pipelines");
    click("pipeline-" + preset);
    assert.ok(renderText(form).includes("Запустить ревью"));
    assert.equal(form.mode, "review-only");
    assert.equal(form.reviewStrategy, "consensus");
    const controls = renderButtons(form);
    for (const id of ["orch-toggle-implement", "orch-toggle-test", "orch-driver-agent", "orch-sequential", "orch-parallel", "review-rounds-1"]) {
      assert.equal(controls.has(id), false, id);
    }
    form.task.set_value("Review search");
    form.prScope.set_value("main..HEAD");
    selectLanguage("en");
    click("orch-plan");
    await cx.drain();
    const preview = renderText(form).join(" ");
    assert.match(preview, /Review only.*Consensus/);
    assert.doesNotMatch(preview, /Implementer|Tester|Fix|herdr-developer|herdr-tester/);
    click("run-orchestration");
    await cx.drain();
    assert.equal(form.error, "");
    assert.equal(overlay.part, "pipelineRun");
    const { roles, mode, task, scope, reviewStrategy, skills } = overlay.config;
    assert.deepEqual([mode, task, scope, reviewStrategy], ["review-only", "Review search", "main..HEAD", "consensus"]);
    assert.deepEqual(Object.keys(skills), ["review"]);
    assert.deepEqual(roles.map(row => row.id), clients);
    for (const [index, row] of roles.entries()) {
      assert.equal(row.stage, "review-" + (index + 1));
      assert.deepEqual(row.skills, ["herdr-reviewer"]);
      assert.ok(row.argv.includes(row.id === "codex" ? "read-only" : "plan"));
    }
    assert.equal(host.commands.length, 0);
    form.close();
  });
}

test("review-only permissions follow each reviewer and client across mode changes, reset and reordering", t => {
  const folder = project(t), form = new Orchestration(), cx = taskContext();
  form.init({ folder });
  const click = id => clickOrchestration(form, cx, id);
  const permissions = () => teamRoles(form).filter(row => row.round).map(row => row.options.permission);
  click("orch-driver-agent");
  click("orch-toggle-review-1");
  click("orch-review-1-agy-permission-full");
  click("review-1-codex");
  click("orch-review-1-codex-permission-workspace");
  click("review-only");
  assert.equal(form.managed, true);
  assert.deepEqual(permissions(), ["workspace", "plan"]);
  click("orch-toggle-review-1");
  click("review-1-agy");
  assert.deepEqual(permissions(), ["full", "plan"]);
  click("orch-reset-review-1");
  assert.deepEqual(permissions(), ["plan", "plan"]);
  click("review-1-codex");
  assert.deepEqual(permissions(), ["workspace", "plan"]);
  click("orch-review-1-codex-permission-full");
  click("review-first");
  assert.deepEqual(permissions(), ["full", "plan"]);
  click("review-only");
  click("review-rounds-3");
  click("orch-remove-review-2");
  assert.equal(renderButtons(form).has("orch-remove-review-1"), false);
  click("orch-down-review-1");
  assert.deepEqual(permissions(), ["plan", "full"]);
  click("orch-toggle-review-2");
  click("orch-reset-review-2");
  assert.deepEqual(permissions(), ["plan", "read-only"]);
  form.close();
});

test("review-only launch plan saves and relaunches explicit full access without changing other reviewers", async t => {
  const folder = project(t), cx = taskContext(), form = new Orchestration();
  host.appHomeDir = process.cwd();
  const previous = host.openOverlay, launches = [];
  host.openOverlay = spec => { launches.push(spec.props.config); };
  t.after(() => { host.openOverlay = previous; });
  form.init({ folder, space: "s1" });
  const click = id => clickOrchestration(form, cx, id);
  click("orch-pipelines");
  click("pipeline-consensus");
  click("review-rounds-3");
  click("review-3-codex");
  click("orch-plan");
  await cx.drain();
  click("orch-review-1-codex-permission-full");
  click("orch-review-2-agy-permission-full");
  assert.deepEqual(teamRoles(form).map(row => row.options.permission), ["full", "full", "read-only"]);
  click("orch-plan");
  click("orch-pipelines");
  form.library.name.set_value("Team");
  click("pipeline-save");
  const { settings } = savedPipelines()[0];
  assert.deepEqual(Object.keys(settings).sort(), ["managed", "mode", "reviewStages", "reviewStrategy"]);
  assert.deepEqual(settings.reviewStages.map(row => row.options[row.agent].permission), ["full", "full", "read-only"]);
  click("pipeline-quick");
  click("orch-pipelines");
  click("pipeline-saved-0");
  form.task.set_value("Check paging");
  click("run-orchestration");
  await cx.drain();
  assert.equal(form.error, "");
  form.close();
  const reopened = new Orchestration();
  reopened.init({ folder, space: "s1" });
  clickOrchestration(reopened, cx, "run-orchestration");
  await cx.drain();
  assert.equal(reopened.error, "");
  reopened.close();
  assert.equal(launches.length, 2);
  for (const { mode, roles } of launches) {
    assert.equal(mode, "review-only");
    assert.deepEqual(roles.map(row => [row.id, row.options.permission]), [
      ["codex", "full"], ["agy", "full"], ["codex", "read-only"],
    ]);
    assert.ok(roles[0].argv.includes("--dangerously-bypass-approvals-and-sandbox"));
    assert.ok(roles[1].argv.includes("--dangerously-skip-permissions"));
    assert.ok(roles[2].argv.includes("read-only"));
    assert.doesNotMatch(roles[2].argv.join(" "), /dangerously/);
  }
  assert.equal(host.prefs.has("herdr-customs.ru-en.agent-options"), false);
});

test("legacy live consensus migrates once while named teams and explicit fix choices keep their roles", t => {
  const folder = project(t), cx = taskContext(), key = "herdr-customs.ru-en.orchestration";
  const legacy = { mode: "review-first", reviewStrategy: "consensus", managed: true, implement: "codex", test: "codex",
    reviewStages: [{ agent: "agy", focus: "correctness" }, { agent: "claude", focus: "security" }] };
  host.prefs.set(key, legacy);
  host.prefs.set(key + ".pipelines", [{ name: "Original", settings: legacy }]);
  const form = new Orchestration();
  form.init({ folder });
  assert.equal(form.mode, "review-only");
  assert.deepEqual(teamRoles(form).map(({ id, focus }) => [id, focus]), [["agy", "correctness"], ["claude", "security"]]);
  clickOrchestration(form, cx, "orch-pipelines");
  clickOrchestration(form, cx, "pipeline-saved-0");
  assert.equal(form.mode, "review-first");
  assert.deepEqual(teamRoles(form).map(role => role.stage), ["lead", "review-1", "review-2", "test"]);
  form.close();
  const reopened = new Orchestration();
  reopened.init({ folder });
  assert.equal(reopened.mode, "review-first");
  reopened.close();
});

test("only the unmodified legacy parallel template migrates to review only", t => {
  const folder = project(t), key = "herdr-customs.ru-en.orchestration";
  const legacy = { mode: "review-first", reviewStrategy: "parallel", managed: true, implement: "codex", test: "codex",
    options: { implement: { codex: { model: "gpt-6.3-astra", effort: "high", permission: "workspace" } }, test: {} },
    reviewStages: [{ agent: "agy", focus: "correctness" }, { agent: "claude", focus: "security" }, { agent: "codex", focus: "performance" }] };
  for (const [settings, expected] of [[legacy, "review-only"], [{ ...legacy, test: "" }, "review-first"]]) {
    host.prefs.set(key, settings);
    const form = new Orchestration();
    form.init({ folder });
    assert.equal(form.mode, expected);
    form.close();
  }
});

for (const kind of ["local", "ssh", "machine"]) {
  test("opting into fixes after Codex and Neon review sends the correct scope, permissions and tally command (" + kind + ")", async t => {
    const root = project(t), cx = taskContext(), form = new Orchestration();
    const machine = kind === "machine" ? "build" : null, target = kind === "ssh" ? "dev@build" : null;
    const folder = kind === "local" ? root : "/work/project";
    host.appHomeDir = root;
    host.space.machine = machine;
    if (machine) host.space.folder = folder;
    if (target) host.prefs.set("herdr-customs.ru-en.ssh-projects", [{ space: "s1", target, folder, allowAgentSsh: true }]);
    const mod = join("mods", "herdr-ru-en");
    for (const name of ["skills", "node-helper.cjs", "consensus-rules.js"]) {
      cpSync(join(process.cwd(), mod, name), join(root, mod, name), { recursive: true });
    }
    host.prefs.set("herdr-customs.ru-en.agent-options", {
      codex: { permission: "full", model: "gpt-6-luna" }, agy: { permission: "full", model: "gemini-4-carbon" },
    });
    form.init({ folder, space: "s1", machine, target });
    const click = id => clickOrchestration(form, cx, id);
    click("orch-pipelines");
    click("pipeline-consensus");
    click("review-first");
    click("orch-driver-agent");
    form.task.set_value("Проверить изменения и исправить дефекты");
    const scope = 'main...HEAD, только "поиск" & пагинация';
    form.prScope.set_value(scope);
    click("orch-plan");
    await cx.drain();
    click("run-orchestration");
    form.prScope.set_value("changed while launching");
    await cx.drain();
    assert.equal(form.error, "");
    const { plan } = latestOrchestrationLaunch();
    assert.equal(plan.mode, "review-first");
    assert.equal(plan.reviewStrategy, "consensus");
    assert.equal(plan.consensus.scope, scope);
    assert.equal(plan.consensus.maxExchanges, 2);
    assert.deepEqual(plan.consensus.participants, ["R1", "R2"]);
    assert.equal(plan.reviewer.id, "codex");
    assert.deepEqual(plan.reviewer.argv, buildAgentArgs("codex", {
      model: "gpt-6.3-astra", effort: "high", permission: "read-only",
    }, { ssh: Boolean(target) }));
    assert.equal(plan.additionalReviewers[0].id, "agy");
    assert.deepEqual(plan.additionalReviewers[0].argv, interactiveAgentArgs("agy",
      ["agy", "--model", "gemini-4-neon-high", "--mode", "plan"], { local: !machine }));
    if (machine) {
      assert.equal(plan.consensus.tallyArgv, undefined);
      assert.ok(plan.orchestrationSkill.includes("consensus.participants"));
      assert.ok(plan.reviewer.skillText.includes("reconsider"));
    } else {
      const [node, ...argv] = plan.consensus.tallyArgv;
      assert.equal(node, "node");
      const result = await exec(node, [...argv, "F1,F2,F3", "R1:F1=fix,F2=extra,F3=out", "R2:F1=fix,F2=fix,F3=out"]);
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), { F1: "fix", F2: "disputed", F3: "out" });
    }
    form.close();
  });
}

test("opting into parallel fixes sends a frozen, reordered plan with per-round focus and matching history", async t => {
  const folder = project(t), cx = taskContext(), form = new Orchestration();
  host.appHomeDir = folder;
  const skills = join("mods", "herdr-ru-en", "skills");
  cpSync(join(process.cwd(), skills), join(folder, skills), { recursive: true });
  form.init({ folder, space: "s1" });
  form.task.set_value("Проверить изменения");
  const click = id => clickOrchestration(form, cx, id);
  click("orch-pipelines");
  assert.equal(renderButtons(form).has("run-orchestration"), false);
  form.launch(cx);
  assert.equal(form.launching, undefined);
  click("pipeline-parallel");
  click("review-first");
  click("orch-parallel");
  click("orch-driver-agent");
  assert.equal(form.reviewStrategy, "parallel");
  assert.equal(form.task.value(), "Проверить изменения");
  click("orch-toggle-review-2");
  click("orch-review-2-claude-model-sonnet");
  click("orch-up-review-2");
  assert.equal(form.expandedRole, form.reviewStages[0]);
  assert.equal(renderButtons(form).has("orch-up-review-1"), false);
  click("orch-toggle-review-3");
  click("orch-focus-review-3-tests");
  click("orch-review-3-codex-model-gpt-6.3-astra");
  click("orch-review-3-codex-effort-persistent");
  click("run-orchestration");
  assert.equal(renderButtons(form).has("orch-pipelines"), false);
  form.launch(cx);
  await cx.drain();
  assert.equal(form.error, "");
  assert.equal(host.commands.filter(event => event.command === "tab.new").length, 1);
  const { plan } = latestOrchestrationLaunch();
  assert.equal(plan.reviewStrategy, "parallel");
  assert.equal(plan.consensus, undefined);
  assert.equal(plan.task, "Проверить изменения");
  assert.ok(launchedAgent().args.includes("gpt-6.3-astra"));
  const reviewers = [plan.reviewer, ...plan.additionalReviewers];
  assert.deepEqual(reviewers.map(row => [row.round, row.id, row.focus]),
    [[1, "claude", "security"], [2, "agy", "correctness"], [3, "codex", "tests"]]);
  assert.ok(reviewers[0].argv.includes("sonnet"));
  assert.ok(reviewers[2].argv.includes('model_reasoning_effort="persistent"'));
  assert.ok(reviewers[2].argv.includes("model_context_window=872000"));
  assert.ok(reviewers[2].argv.some(arg => arg.startsWith("tui.status_line=") && arg.includes("context-remaining")));
  assert.ok(reviewers[2].argv.includes("read-only"));
  const [history] = contextHistory({ folder }, "codex", { receipt: { id: plan.contextRun, role: "review-3" } });
  assert.deepEqual([history.round, history.focus, history.model, history.effort], [3, "tests", "gpt-6.3-astra", "persistent"]);
});

test("saved pipelines pin inherited models and exclude the task, context and inactive permissions", t => {
  const folder = project(t), cx = taskContext(), form = new Orchestration();
  const optionsKey = "herdr-customs.ru-en.agent-options";
  host.prefs.set(optionsKey, { codex: { model: "gpt-6.2-sol", effort: "high", permission: "full" } });
  form.init({ folder, space: "s1" });
  const click = id => clickOrchestration(form, cx, id);
  form.task.set_value("PRIVATE");
  selectFile({ folder }, "codex", { source: "project", path: "PRIVATE/AGENTS.md" }, true);
  click("review-1-codex");
  click("orch-toggle-review-1");
  click("orch-review-1-codex-permission-full");
  click("review-1-claude");
  click("orch-focus-review-1-performance");
  click("test-");
  click("orch-pipelines");
  for (const invalid of ["  ", "x".repeat(61)]) {
    form.library.name.set_value(invalid);
    click("pipeline-save");
    assert.deepEqual(savedPipelines(), []);
  }
  form.library.name.set_value("  Для UI  ");
  form.library.name.emit("submit", cx);
  const [entry] = savedPipelines();
  assert.equal(entry.name, "Для UI");
  assert.doesNotMatch(JSON.stringify(entry), /PRIVATE|full/);
  assert.deepEqual(entry.settings.options.implement.codex, { model: "gpt-6.2-sol", effort: "high", permission: "workspace" });
  assert.deepEqual(entry.settings.options.test, {});
  click("pipeline-feature");
  form.close();
  host.prefs.set(optionsKey, { codex: { model: "gpt-6.3-astra" } });
  const other = new Orchestration();
  other.init({ folder: "/other", machine: "remote" });
  clickOrchestration(other, cx, "orch-pipelines");
  clickOrchestration(other, cx, "pipeline-saved-0");
  assert.equal(other.task.value(), "");
  assert.deepEqual(selectedFiles(other.project, "codex"), []);
  assert.deepEqual(teamRoles(other).map(row => row.options.model), ["gpt-6.2-sol", "default"]);
  assert.equal(other.reviewStages[0].focus, "performance");
  assert.equal(other.tester.agent, "");
  clickOrchestration(other, cx, "review-1-codex");
  assert.equal(teamRoles(other)[1].options.permission, "read-only");
  assert.equal(entry.settings.reviewStages[0].agent, "claude");
  other.close();
});

test("pipeline selection can be undone and replacement and deletion each require confirmation", t => {
  const folder = project(t), cx = taskContext(), form = new Orchestration();
  form.init({ folder });
  const click = id => clickOrchestration(form, cx, id);
  click("review-rounds-2");
  click("orch-parallel");
  const original = pipelineSettings(form);
  click("orch-pipelines");
  form.library.name.set_value("CI");
  click("pipeline-save");
  click("pipeline-quick");
  assert.equal(form.tester.agent, "");
  click("orch-pipelines");
  click("pipeline-undo");
  assert.deepEqual(pipelineSettings(form), original);
  click("orch-remove-review-1");
  assert.equal(form.reviewStrategy, "sequential");
  click("orch-pipelines");
  form.library.name.set_value("CI");
  click("pipeline-save");
  assert.equal(savedPipelines()[0].settings.reviewStages.length, 2);
  click("pipeline-save");
  assert.equal(savedPipelines().length, 1);
  assert.equal(savedPipelines()[0].settings.reviewStages.length, 1);
  click("pipeline-remove-0");
  assert.equal(savedPipelines().length, 1);
  click("pipeline-remove-0");
  assert.deepEqual(savedPipelines(), []);
  click("pipeline-back");
  assert.equal(host.commands.length, 0);
  form.close();
});

test("the plan checks the CLI on the correct host without dispatching a task and recovers after lookup failure", async t => {
  const folder = project(t), cx = taskContext(), calls = [];
  t.mock.method(host, "knownAgents", async ({ on }) => {
    calls.push(on);
    if (calls.length === 1) throw Error("offline");
    return [{ key: "antigravity", installed: true }, { key: "codex", installed: false }];
  });
  for (const location of [{ target: "dev@build" }, { machine: "build" }]) {
    const form = new Orchestration();
    form.init({ folder, ...location });
    form.task.set_value("Private draft");
    const click = id => clickOrchestration(form, cx, id);
    click("orch-plan");
    assert.equal(form.checkingAgents, true);
    await cx.drain();
    assert.equal(form.checkingAgents, false);
    assert.equal(Boolean(form.programs), Boolean(location.machine));
    assert.doesNotThrow(() => renderButtons(form));
    click("orch-plan");
    assert.ok(renderButtons(form).has("orch-pipelines"));
    assert.equal(form.task.value(), "Private draft");
    form.close();
  }
  assert.deepEqual(calls, [null, "build"]);
  assert.equal(host.commands.length, 0);
});

test("a full team reads the model catalog once per render and drops unsupported focus and strategy", t => {
  const folder = project(t), form = new Orchestration();
  host.prefs.set("herdr-customs.ru-en.orchestration", {
    reviewStrategy: "malformed", reviewStages: Array.from({ length: 10 }, () => ({ agent: "codex", focus: "constructor" })),
  });
  form.init({ folder });
  assert.equal(form.reviewStrategy, "sequential");
  assert.ok(teamRoles(form).filter(row => row.round).every(row => row.focus === "general"));
  const get = t.mock.method(host.prefs, "get");
  renderButtons(form);
  assert.equal(get.mock.calls.filter(call => call.arguments[0] === "herdr-customs.ru-en.codex-models").length, 1);
  form.close();
});

test("saved review stages recover from empty, malformed and oversized lists", t => {
  const folder = project(t);
  const agents = ["agy", "claude", "codex"];
  const long = Array.from({ length: MAX_REVIEW_ROUNDS + 3 }, (_, i) => ({ agent: agents[i % agents.length] }));
  for (const [reviewStages, expected] of [
    [[], ["claude"]],
    [[null, "old", []], ["claude"]],
    [[{ agent: "unknown" }, { agent: "constructor" }, { agent: { toString: null } }, { agent: "codex" }], ["agy", "agy", "agy", "codex"]],
    [[null, ...long], long.slice(0, MAX_REVIEW_ROUNDS).map(stage => stage.agent)],
  ]) {
    host.prefs.set("herdr-customs.ru-en.orchestration", { review: "claude", reviewStages });
    const form = new Orchestration();
    form.init({ folder });
    assert.deepEqual(form.reviewStages.map(stage => stage.agent), expected);
    assert.doesNotThrow(() => renderButtons(form));
  }
});

test("removing a middle review card preserves neighboring settings, order and expansion", t => {
  const folder = project(t), cx = taskContext(), form = new Orchestration();
  form.init({ folder });
  assert.equal(renderButtons(form).has("orch-remove-review-1"), false);
  clickOrchestration(form, cx, "review-rounds-3");
  clickOrchestration(form, cx, "review-2-claude");
  clickOrchestration(form, cx, "review-3-codex");
  clickOrchestration(form, cx, "orch-toggle-review-3");
  clickOrchestration(form, cx, "orch-review-3-codex-effort-high");
  const last = form.reviewStages[2];
  clickOrchestration(form, cx, "orch-remove-review-2");
  assert.deepEqual(form.reviewStages.map(stage => stage.agent), ["agy", "codex"]);
  assert.equal(form.expandedRole, last);
  assert.ok(renderButtons(form).has("orch-review-2-codex-effort-high"));
  form.close();

  const reopened = new Orchestration();
  reopened.init({ folder });
  assert.deepEqual(reopened.reviewStages.map(stage => stage.agent), ["agy", "codex"]);
  assert.equal(reopened.reviewStages[1].options.codex.effort, "high");
  clickOrchestration(reopened, cx, "orch-toggle-review-2");
  clickOrchestration(reopened, cx, "orch-remove-review-2");
  assert.equal(reopened.expandedRole, null);
  assert.equal(renderButtons(reopened).has("orch-remove-review-1"), false);
});

test("review rounds inherit the legacy reviewer and persist independent settings when resized", t => {
  const folder = project(t), cx = taskContext();
  const key = "herdr-customs.ru-en.orchestration";
  const options = { model: "sonnet", effort: "high", permission: "plan" };
  host.prefs.set(key, { mode: "implement-first", review: "claude", options: { review: { claude: options } }, test: "" });
  const form = new Orchestration();
  form.init({ folder });
  assert.deepEqual(form.reviewStages, [{ agent: "claude", options: { claude: options } }]);
  clickOrchestration(form, cx, "review-rounds-3");
  clickOrchestration(form, cx, "orch-toggle-review-2");
  clickOrchestration(form, cx, "orch-review-2-claude-model-haiku");
  clickOrchestration(form, cx, "review-3-codex");
  form.close();

  const reopened = new Orchestration();
  reopened.init({ folder });
  assert.equal(reopened.mode, "implement-first");
  assert.equal(reopened.tester.agent, "");
  assert.deepEqual(reopened.reviewStages.map(stage => stage.agent), ["claude", "claude", "codex"]);
  assert.deepEqual(reopened.reviewStages.map(stage => stage.options.claude.model), ["sonnet", "haiku", "sonnet"]);
  clickOrchestration(reopened, cx, "review-rounds-" + MAX_REVIEW_ROUNDS);
  assert.equal(reopened.reviewStages.length, MAX_REVIEW_ROUNDS);
  assert.equal(reopened.reviewStages.at(-1).agent, "codex");
  clickOrchestration(reopened, cx, "orch-toggle-review-" + MAX_REVIEW_ROUNDS);
  clickOrchestration(reopened, cx, "review-rounds-1");
  assert.equal(reopened.expandedRole, null);
  reopened.close();
  assert.deepEqual(host.prefs.get(key).reviewStages, [{ agent: "claude", options: { claude: options } }]);
});

for (const kind of ["local", "ssh", "machine"]) {
  test("orchestration launches the selected review rounds (" + kind + " project)", async t => {
    const root = project(t), cx = taskContext();
    const folder = kind === "local" ? root : "/work/project";
    const machine = kind === "machine" ? "build" : null;
    const target = kind === "ssh" ? "dev@build" : null;
    host.appHomeDir = root;
    host.space.machine = machine;
    if (machine) host.space.folder = folder;
    const skillsDir = join("mods", "herdr-ru-en", "skills");
    cpSync(join(process.cwd(), skillsDir), join(root, skillsDir), { recursive: true });
    if (target) host.prefs.set("herdr-customs.ru-en.ssh-projects", [{ space: "s1", target, folder, allowAgentSsh: true }]);

    const form = new Orchestration();
    form.init({ folder, space: "s1", machine, target, overlay: "orchestration-test" });
    clickOrchestration(form, cx, "orch-driver-agent");
    const task = "Первая строка\n\n" + "ы".repeat(700) + "\nПоследняя строка.\n";
    form.task.set_value(task);
    if (kind !== "local") {
      clickOrchestration(form, cx, "review-rounds-3");
      clickOrchestration(form, cx, "review-2-claude");
      clickOrchestration(form, cx, "orch-toggle-review-2");
      clickOrchestration(form, cx, "orch-review-2-claude-model-sonnet");
      clickOrchestration(form, cx, "review-3-codex");
    }
    if (machine) clickOrchestration(form, cx, "implement-first");
    if (target) clickOrchestration(form, cx, "test-");
    clickOrchestration(form, cx, "run-orchestration");
    await cx.drain();
    assert.equal(form.error, "");
    assert.deepEqual(host.closedOverlays, ["orchestration-test"]);
    const { plan } = latestOrchestrationLaunch();
    assert.equal(plan.task, task);
    assert.equal(host.prefs.get(form.draftKey), task);
    const reviewers = [plan.reviewer, ...plan.additionalReviewers];
    assert.equal(plan.mode, machine ? "implement-first" : "review-first");
    assert.equal(plan.reviewRounds, kind === "local" ? 1 : 3);
    assert.deepEqual(reviewers.map(entry => entry.round), kind === "local" ? [1] : [1, 2, 3]);
    assert.deepEqual(reviewers.map(entry => entry.id), kind === "local" ? ["agy"] : ["agy", "claude", "codex"]);
    assert.ok(reviewers.every(entry => entry.argv.includes(entry.id)));
    assert.deepEqual(reviewers[0].argv, interactiveAgentArgs("agy",
      buildAgentArgs("agy", { permission: "plan" }, { ssh: Boolean(target) }), { local: !machine }));
    if (kind !== "local") {
      assert.deepEqual(reviewers[1].argv, ["claude", "--model", "sonnet", "--permission-mode", "plan"]);
      assert.deepEqual(reviewers[2].argv, buildAgentArgs("codex", { permission: "read-only" }, { ssh: Boolean(target) }));
    }
    assert.equal(plan.tester?.id ?? null, target ? null : "codex");
    assert.equal(plan.server ?? null, machine);
    assert.deepEqual(plan.ssh ?? null, target ? { target, directory: folder } : null);
    if (machine) {
      assert.equal(plan.reviewer.skillText, readFileSync(join(root, skillsDir, "herdr-reviewer", "SKILL.md"), "utf8").trim());
    } else {
      assert.ok(existsSync(plan.reviewer.skill));
    }
  });
}

test("ten machine DeepSeek rounds resolve one launcher and carry its script once per run", async t => {
  const folder = project(t), cx = taskContext(), machine = "build";
  host.space.machine = machine;
  host.appHomeDir = process.cwd();
  const lookup = t.mock.method(host, "knownAgents", async ({ on }) => {
    assert.equal(on, machine);
    return [{ key: "claude", installed: true }];
  });
  const probe = t.mock.method(host, "execOnMachine", async (on, program, args) => {
    assert.deepEqual([on, program, args], [machine, "bash", ["--version"]]);
    return { code: 0 };
  });
  host.prefs.set("herdr-customs.ru-en.orchestration", { implement: "deepseek", review: "deepseek", test: "deepseek" });
  const open = () => {
    const form = new Orchestration();
    form.init({ folder, space: "s1", machine });
    form.task.set_value("Review the current changes");
    return form;
  };
  const form = open();
  clickOrchestration(form, cx, "orch-driver-agent");
  clickOrchestration(form, cx, "review-rounds-10");
  clickOrchestration(form, cx, "orch-toggle-review-4");
  clickOrchestration(form, cx, "orch-review-4-deepseek-model-deepseek-v4-pro[1m]");
  clickOrchestration(form, cx, "run-orchestration");
  await cx.drain();
  assert.equal(form.error, "");
  const { argv, plan } = latestOrchestrationLaunch();
  const script = readFileSync(join(host.appHomeDir, "mods", "herdr-ru-en", "deepseek.sh"), "utf8").replaceAll("\r\n", "\n");
  assert.equal(JSON.stringify(plan).split(JSON.stringify(script)).length - 1, 1);
  assert.deepEqual(plan.deepSeekArgvPrefix.slice(0, 3), ["bash", "-c", script]);
  assert.deepEqual(argv.slice(0, -1), [...plan.deepSeekArgvPrefix, "deepseek-flash[1m]", "", "acceptEdits"]);
  assert.deepEqual(plan.tester.argv, ["deepseek-flash[1m]", "", ""]);
  const reviewers = [plan.reviewer, ...plan.additionalReviewers];
  assert.equal(reviewers.length, 10);
  for (const [index, round] of reviewers.entries()) {
    assert.equal(round.round, index + 1);
    assert.deepEqual(round.argv, [index === 3 ? "deepseek-v4-pro[1m]" : "deepseek-flash[1m]", "", "plan"]);
  }
  assert.equal(lookup.mock.callCount(), 1);
  assert.equal(probe.mock.callCount(), 1);

  const native = ["/opt/tools/deepseek"];
  lookup.mock.mockImplementation(async () => [{ key: "deepseek", installed: true, run: native }]);
  const next = open();
  clickOrchestration(next, cx, "run-orchestration");
  await cx.drain();
  assert.equal(next.error, "");
  const second = latestOrchestrationLaunch();
  assert.equal(second.plan.deepSeekArgvPrefix, undefined);
  assert.deepEqual(second.plan.reviewer.argv, native);
  assert.equal(lookup.mock.callCount(), 2);
  assert.equal(probe.mock.callCount(), 1);
});

test("orchestration tabs match DeepSeek detection and unreported agent lists", t => {
  project(t);
  assert.equal(isDeepSeek({ tab: { named: true, name: "Оркестрация · DeepSeek" } }), true);
  assert.equal(isDeepSeek({ tab: { named: true, name: "Orchestration · DeepSeek" } }), true);
  assert.equal(isDeepSeek({ tab: { named: true, name: "mydeepseek-app" } }), false);
  const space = {
    id: "s1",
    tabs: [
      { id: "t1", named: true, name: "Оркестрация · Codex" },
      { id: "t2", named: true, name: "DeepSeek" },
      { id: "t3", named: true, name: "Shell" },
    ],
  };
  const missing = unreportedAgentTabs(space, [{ tab: "t2" }]);
  assert.deepEqual(missing.map(tab => tab.id), ["t1"]);
});

test("rememberSshSpaces prunes closed SSH spaces once local spaces are present", t => {
  project(t);
  host.spaces = [
    { id: "s-open", machine: null, tabs: [] },
    { id: "s-new", machine: null, tabs: [{ named: true, name: "SSH · prod · /srv/app" }] },
  ];
  host.prefs.set("herdr-customs.ru-en.ssh-projects", [
    { target: "old", folder: "/old", space: "s-closed" },
    { target: "keep", folder: "/keep", space: "s-open", allowAgentSsh: true },
    { target: "prod", folder: "/srv/app" },
  ]);
  rememberSshSpaces();
  assert.deepEqual(host.prefs.get("herdr-customs.ru-en.ssh-projects"), [
    { target: "keep", folder: "/keep", space: "s-open", allowAgentSsh: true },
    { target: "prod", folder: "/srv/app", space: "s-new" },
  ]);
});

test("terminalSelection avoids scanning terminals() for the focused terminal when nothing is selected", t => {
  project(t);
  host.focusedState = { terminal: "t1", shown: null, selection: null };
  host.terminalsList = [{ address: "t1", selection: null }, { address: "t2", selection: { start: { row: 0, col: 0 }, end: { row: 0, col: 3 } } }];
  assert.equal(terminalSelection("t1"), null);
  assert.equal(terminalSelection(), null);
  assert.equal(host.terminalReads, 0);
  // Non-focused terminal still falls back to terminals().
  assert.ok(terminalSelection("t2"));
  assert.equal(host.terminalReads, 1);
});

test("CopyView ignores late async responses after close", async t => {
  project(t);
  const cx = taskContext();
  const view = new CopyView();
  view.init({ terminal: null }, cx);
  view.close();
  view.applyText("late text");
  assert.equal(view.editor, null);
  assert.equal(view.text, "");
});

test("commit graph uses a virtual list for rows and load-more control", t => {
  const root = project(t), cx = taskContext();
  const panel = new Changes();
  panel.context = { key: JSON.stringify({ cwd: root, on: null, space: "s1" }) };
  panel.root = root;
  panel.selected = "__uncommitted__";
  panel.message = "";
  panel.commitFilesCache = new Map();
  panel.branches = [];
  panel.remotes = [];
  panel.worktree = { count: 0, limited: false, staged: { count: 0, files: [] }, unstaged: { count: 0, files: [] } };
  panel.commits = [];
  panel.graphRows = Array.from({ length: 120 }, (_, i) => ({
    id: "c" + i, hash: "c" + i, shortHash: "c" + i, subject: "msg " + i, author: "dev", timestamp: 1,
    refs: [], isMerge: false, isUncommitted: false,
    graph: { col: 0, color: 0, laneCount: 1, topConnected: false, bottomConnected: false, passThrough: [], mergeIn: [], branchOut: [] },
  }));
  panel.hasMoreCommits = true;
  panel.input = { value: () => "", set_value: () => {} };
  panel.handle = { focus: () => {}, release: () => {} };
  const clicks = [];
  panel.selectRow = id => clicks.push(["select", id]);
  panel.loadMoreCommits = () => clicks.push(["more"]);
  panel.render(cx);
  const graphList = host.lists.get("git-graph-list");
  assert.ok(graphList);
  assert.equal(graphList.count, 121);
  assert.equal(graphList.key(0), "graph-c0");
  assert.equal(graphList.key(120), "graph-load-more");
  const rendered = graphList.render({ start: 118, end: 121 });
  assert.equal(rendered.length, 3);
  graphList.onItemClick("graph-c0", cx);
  graphList.onItemClick("graph-load-more", cx);
  assert.deepEqual(clicks, [["select", "c0"], ["more"]]);
});

test("Servers parses SSH hosts and releases inputs on close", t => {
  project(t);
  const parsed = savedHosts('Host prod "staging"\n  HostName 10.0.0.1\nHost *\n  User root\n');
  assert.deepEqual(parsed, [["prod", "10.0.0.1"], ["staging", "10.0.0.1"]]);
  const view = new Servers();
  view.init({}, taskContext());
  view.close();
  assert.equal(view.closed, true);
  assert.equal(view.search, null);
  assert.equal(view.address, null);
});

if (process.platform === "win32") {
  test("Tracker headers use the chosen yc profile and never forward failed or malformed output", t => {
    const root = project(t);
    const script = join(process.cwd(), "scripts", "tracker-headers.ps1");
    const yc = join(root, "mock yc.cmd");
    const run = (output, code) => {
      writeFileSync(yc, [
        "@echo off",
        'if not "%*"=="iam create-token --profile work --no-browser" exit /b 2',
        "echo private-diagnostic 1>&2",
        ...output.map(line => "echo " + line),
        "exit /b " + code, "",
      ].join("\r\n"));
      return spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", script,
        "-YcProfile", "work", "-YcPath", yc], { cwd: root, encoding: "utf8", windowsHide: true });
    };
    const ok = run(["mock-token"], 0);
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(JSON.parse(ok.stdout), { Authorization: "Bearer mock-token" });
    assert.equal(ok.stderr, "");
    for (const result of [run(["mock-token"], 1), run(["mock-token", "extra"], 0), run([], 0)]) {
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout, "");
      assert.doesNotMatch(result.stderr, /mock-token|private-diagnostic/);
    }
  });

  test("a Windows batch launcher receives the literal instruction text through a temporary file", async t => {
    const root = project(t);
    host.appHomeDir = root;
    const script = join(process.cwd(), "mods", "herdr-ru-en", "start-agent.ps1");
    const batch = join(root, "client.cmd"), capture = join(root, "read.cjs");
    writeFileSync(batch, '@echo off\r\n"' + process.execPath + '" "%~dp0read.cjs" %*\r\n');
    writeFileSync(capture, 'const path = process.env.HERDR_INITIAL_PROMPT_FILE; process.stdout.write(JSON.stringify({path, text:require("node:fs").readFileSync(path,"utf8"), args:process.argv.slice(2)}));');
    const prompt = 'Правила\n\nUse "files & folders", %PATH% and |.';
    const argv = await prepareAgentLaunchArgs("claude", [batch], prompt);
    const res = await exec("powershell.exe", ["-NoLogo", "-NoProfile", "-File", script, "-LaunchFile", argv.at(-1)], { cwd: root });
    assert.equal(res.code, 0, res.stderr);
    const received = JSON.parse(res.stdout);
    assert.equal(received.text, prompt);
    assert.equal(received.args[0], "--");
    assert.match(received.args[1], /HERDR_INITIAL_PROMPT_FILE/);
    assert.equal(existsSync(received.path), false);
  });

  test("Windows AGY limits use the installed launcher and keep workstation routing across updates", async t => {
    const root = project(t);
    const mod = join(root, "mods", "herdr-ru-en");
    const install = async () => {
      const result = await exec("powershell.exe", ["-NoProfile", "-File", join(process.cwd(), "install.ps1"), "-AppHome", root]);
      assert.equal(result.code, 0, result.stderr);
    };
    await install();
    writeFileSync(join(mod, "agy-proxy.local.json"), JSON.stringify({
      url: "http://localhost:9000", noProxy: "localhost,example.test", launcher: "%TEST_AGY_LAUNCHER%",
    }));
    await install();
    // Isolate CLI discovery from the real account. The launcher runs "node usage --json".
    const bin = join(root, "agy", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "agy.exe"), "");
    writeFileSync(join(root, "usage"), `
      const { HTTP_PROXY, HTTPS_PROXY, NO_PROXY, AG_LS_PROXY } = process.env;
      if (HTTP_PROXY !== "http://localhost:9000" || HTTPS_PROXY !== HTTP_PROXY ||
          NO_PROXY !== "localhost,example.test" || AG_LS_PROXY || process.argv[2] !== "--json") process.exit(1);
      console.log(JSON.stringify({ command: { data: { groups: [{ name: "Gemini Models",
        buckets: [{ window: "weekly", remaining_fraction: 0.7 }] }] } } }));
    `);
    const env = { ...process.env, LOCALAPPDATA: root, USERPROFILE: root, TEST_AGY_LAUNCHER: process.execPath, AG_LS_PROXY: "old" };
    for (const key of Object.keys(env)) if (key.toLowerCase() === "path") delete env[key];
    env.PATH = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0");
    const read = () => {
      const result = spawnSync(process.execPath, [join(mod, "node-helper.cjs"), "quota", "agy"], { env, cwd: root, encoding: "utf8", windowsHide: true });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    };
    assert.deepEqual(read(), { state: "ok", rows: [{ group: "Gemini Models", minutes: 10080, left: 70, reset: null }] });
    unlinkSync(join(bin, "agy.exe"));
    assert.deepEqual(read(), { state: "missing" });
  });

  test("Windows AGY tabs, resumed chats and limits inherit the CLI environment when the tunnel is offline", t => {
    const root = project(t);
    const script = join(root, "start-agent.ps1");
    cpSync(join(process.cwd(), "mods", "herdr-ru-en", "start-agent.ps1"), script);
    // Name the Node probe "usage" so the limits check has the real argv.
    writeFileSync(join(root, "usage"), `
      const { HTTP_PROXY, HTTPS_PROXY, NO_PROXY, AG_LS_PROXY } = process.env;
      console.log(JSON.stringify({ HTTP_PROXY, HTTPS_PROXY, NO_PROXY, AG_LS_PROXY, args: process.argv.slice(2) }));
    `);
    const routing = { HTTP_PROXY: "http://localhost:9001", HTTPS_PROXY: "http://localhost:9002",
      NO_PROXY: "localhost,example.test", AG_LS_PROXY: "http://localhost:9003" };
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
      $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
      if ($listeners.Port -contains 10809) { exit 77 }
      & $env:TEST_SCRIPT agy $env:TEST_CLIENT usage --json
      & $env:TEST_SCRIPT agy $env:TEST_CLIENT usage --model gemini-4-neon-high
      & $env:TEST_SCRIPT agy $env:TEST_CLIENT usage --conversation previous
    `], { env: { ...process.env, ...routing, TEST_SCRIPT: script, TEST_CLIENT: process.execPath },
      cwd: root, encoding: "utf8", windowsHide: true });
    if (result.status === 77) return t.skip("A local service is already listening on port 10809");
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line)), [
      { ...routing, args: ["--json"] },
      { ...routing, args: ["--model", "gemini-4-neon-high"] },
      { ...routing, args: ["--conversation", "previous"] },
    ]);
  });

  test("Windows AGY sessions and orchestration pass the explicit proxy, cwd and literal client arguments to the child", async t => {
    const root = project(t);
    host.appHomeDir = join(root, "Herdr profile");
    const installed = await exec("powershell.exe", ["-NoLogo", "-NoProfile", "-File", join(process.cwd(), "install.ps1"), "-AppHome", host.appHomeDir]);
    assert.equal(installed.code, 0, installed.stderr);
    const probe = join(root, "probe with spaces.cjs");
    writeFileSync(probe, `const {HTTP_PROXY, HTTPS_PROXY, NO_PROXY, AG_LS_PROXY} = process.env;
      console.log(JSON.stringify({HTTP_PROXY, HTTPS_PROXY, NO_PROXY, AG_LS_PROXY, cwd: process.cwd(), args: process.argv.slice(2)}));`);
    const env = { ...process.env, HTTP_PROXY: "old-http", HTTPS_PROXY: "old-https", NO_PROXY: "old-bypass", AG_LS_PROXY: "old-ls" };
    const flags = ["--model", "some model", "--mode", "plan"];
    const command = [process.execPath, probe, ...flags];
    const prompt = 'Проверь "кавычки" & $env:PATH и C:\\work dir\\';
    const proxy = { url: "http://localhost:9000", noProxy: "localhost,example.test" };
    writeFileSync(join(host.appHomeDir, "mods", "herdr-ru-en", "agy-proxy.local.json"), JSON.stringify(proxy));
    const expected = { HTTP_PROXY: proxy.url, HTTPS_PROXY: proxy.url, NO_PROXY: proxy.noProxy, cwd: root };
    const run = ([program, ...args]) => {
      const result = spawnSync(program, args, { env, cwd: root, encoding: "utf8", windowsHide: true });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    };

    const cx = taskContext();
    startAgent({ key: "antigravity", name: "AGY", run: command }, false, cx);
    await cx.drain();
    assert.deepEqual(run(host.commands[0].args.argv), { ...expected, args: [...flags, "--model", "gemini-4-neon-xhigh"] });

    const helper = interactiveAgentArgs("agy", command);
    assert.deepEqual(run([...helper, "--prompt-interactive", prompt]), { ...expected, args: [...flags, "--prompt-interactive", prompt] });
    const prepared = await prepareAgentLaunchArgs("agy", command, prompt);
    assert.deepEqual(run(prepared), { ...expected, args: [...flags, "--prompt-interactive", prompt] });
    const other = await prepareAgentLaunchArgs("claude", command, prompt);
    assert.deepEqual(run(other), { HTTP_PROXY: "old-http", HTTPS_PROXY: "old-https", NO_PROXY: "old-bypass", AG_LS_PROXY: "old-ls",
      cwd: root, args: [...flags, "--", prompt] });
  });

  test("prepareAgentLaunchArgs + start-agent.ps1 safely forwards JSON, quotes, backslashes and metacharacters and cleans up", async t => {
    const root = project(t);
    host.appHomeDir = root;
    const prompt = JSON.stringify({
      task: 'Check "quotes", path C:\\dir\\, symbols & | > %PATH% and кириллица',
      size: "x".repeat(9000),
    });
    const script = join(process.cwd(), "mods", "herdr-ru-en", "start-agent.ps1");
    const argv = await prepareAgentLaunchArgs("claude", [process.execPath, "-e", "process.stdout.write(JSON.stringify(process.argv.slice(1)))"], prompt);
    const fileIdx = argv.indexOf("-LaunchFile");
    assert.ok(fileIdx >= 0, "expected -LaunchFile transport on Windows");
    const launchFile = argv[fileIdx + 1];
    assert.equal(existsSync(launchFile), true);
    const res = await exec("powershell.exe", ["-NoLogo", "-NoProfile", "-File", script, "-LaunchFile", launchFile], { cwd: root });
    assert.equal(res.code, 0, res.stderr);
    assert.equal(existsSync(launchFile), false, "temporary launch file must be deleted");
    const received = JSON.parse(res.stdout);
    assert.deepEqual(received, [prompt]);
  });

  test("install.ps1 installs skills, terminal fonts, key bindings and Night Run without speech assets", async t => {
    const appHome = project(t);
    const installer = join(process.cwd(), "install.ps1");
    const res = await exec("powershell.exe", ["-NoLogo", "-NoProfile", "-File", installer, "-AppHome", appHome], { cwd: process.cwd() });
    assert.equal(res.code, 0, res.stderr);
    for (const file of await discoverFiles({ folder: appHome }, "herdr")) {
      const path = join("mods", "herdr-ru-en", "skills", file.path);
      assert.deepEqual(readFileSync(join(appHome, path)), readFileSync(path));
    }
    assert.equal(existsSync(join(appHome, "AGENTS.md")), false);
    const fonts = join("mods", "herdr-ru-en", "fonts");
    for (const name of ["CascadiaMono.ttf", "OFL.txt"]) {
      assert.ok(readFileSync(join(appHome, fonts, name)).equals(readFileSync(join(fonts, name))), name);
    }
    assert.equal(existsSync(join(appHome, fonts, "CascadiaMonoItalic.ttf")), false);
    const keysPath = join(appHome, "keys.json");
    const mod = join("mods", "herdr-ru-en");
    const layout = JSON.parse(readFileSync(join(appHome, "layouts", "herdr-ru-en.json"), "utf8"));
    assert.equal(layout.theme, "herdr-night-run");
    const theme = join("themes", layout.theme + ".json");
    assert.deepEqual(readFileSync(join(appHome, theme)), readFileSync(theme));
    for (const file of ["history.js", "node-helper.cjs", "project-history.js",
      "night-run.svg", "night-route.svg"]) {
      assert.deepEqual(readFileSync(join(appHome, mod, file)), readFileSync(join(mod, file)), file);
    }
    for (const obsolete of ["voice.js", "voice-state.cjs", "voice-menu.js", "voice.svg", "voice",
      "review-consensus.cjs", "quota-reader.cjs", "history-reader.cjs", "start-orchestration.ps1",
      "deepseek-balance.ps1", "deepseek-settings.json", "agy-proxy.json", "tracker-headers.ps1"]) {
      assert.equal(existsSync(join(appHome, mod, obsolete)), false, obsolete);
    }
    assert.equal(existsSync(keysPath), true);
    const parsed = JSON.parse(readFileSync(keysPath, "utf8"));
    assert.equal(parsed.global["ctrl-shift-p"], "app.palette");
    assert.equal(parsed.global["ctrl-shift-t"], "tab.new");
    assert.equal(parsed.terminal["ctrl-v"], "terminal.paste_image");
    assert.equal(parsed.terminal["ctrl-shift-y"], "herdr-ru-en.copy-view");
    assert.equal(parsed["layout:herdr-ru-en"]["ctrl-alt-f"], "herdr-ru-en.search-files");
    for (const key of ["ctrl-alt-o", "ctrl-alt-щ"]) {
      assert.equal(parsed["layout:herdr-ru-en"][key], "herdr-ru-en.orchestration");
    }
    assert.equal(parsed.terminal["ctrl-shift-f"], "terminal.search");

    // Existing profiles keep both custom bindings and deliberate omissions.
    const custom = { global: { "ctrl-shift-t": "app.help" }, terminal: { "ctrl-c": "terminal" } };
    writeFileSync(keysPath, JSON.stringify(custom));
    const again = await exec("powershell.exe", ["-NoLogo", "-NoProfile", "-File", installer, "-AppHome", appHome]);
    assert.equal(again.code, 0, again.stderr);
    const merged = JSON.parse(readFileSync(keysPath, "utf8"));
    assert.deepEqual(merged.global, custom.global);
    assert.equal(merged.terminal["ctrl-c"], "terminal");
    assert.equal(merged.terminal["ctrl-shift-y"], "herdr-ru-en.copy-view");
  });
}
