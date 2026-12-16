import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { exec, host, renderButtons, renderHandlers, renderText, taskContext } from "./host.mjs";

const { VOICE_KEY, VoiceMonitor, changeClip, changedPaths, speak, voiceMode, voiceSnapshot } =
  await import("../mods/herdr-ru-en/voice.js");
const { default: VoiceMenu } = await import("../mods/herdr-ru-en/voice-menu.js");
const { default: Chrome } = await import("../mods/herdr-ru-en/workspace-chrome.js");
const { default: Agents } = await import("../mods/herdr-ru-en/agents.js");
const { default: WorkspaceStatus } = await import("../mods/herdr-ru-en/workspace-status.js");
const { Subscriptions } = await import("../mods/herdr-ru-en/subscriptions.js");
const { languageSwitch } = await import("../mods/herdr-ru-en/switch.js");
const audio = clip => "mods/herdr-ru-en/voice/" + clip + ".mp3";
let clock = 0;

function setup(t) {
  const saved = { ...host };
  const space = { id: "s1", name: "Project", named: true, active: true, tabs: [] };
  Object.assign(host, { theme: "herdr-night-run", prefs: new Map(), spaces: [space], commands: [], calls: [],
    sounds: [], soundEnabled: true, appHomeDir: process.cwd(), panes: [], agentList: [], terminalsList: [] });
  t.after(() => Object.assign(host, saved));
  clock += 60000;
  t.mock.method(Date, "now", () => clock);
  const cx = taskContext(), monitor = new VoiceMonitor();
  cx.sleep = async ms => { clock += ms; };
  const agent = { address: "t1", space: space.id, app: "codex" };
  const report = (status, data) => monitor.update(status ? [{ ...agent, status, ...data }] : [], host.spaces, cx);
  return { cx, space, report };
}

async function repo(t, space) {
  const parent = realpathSync(tmpdir());
  const root = mkdtempSync(join(parent, "herdr-voice-"));
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), parent);
    rmSync(root, { force: true, recursive: true });
  });
  space.folder = root;
  const git = async (...args) => {
    const r = await exec("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost",
      "-c", "commit.gpgSign=false", ...args], { cwd: root });
    assert.equal(r.code, 0, r.stderr);
  };
  await git("init", "-q");
  return { root, git, write: (path, text) => writeFileSync(join(root, path), text) };
}

test("each change summary selects an existing offline clip, independent of path order or duplicate stages", () => {
  const examples = {
    code: "src/файл.cjs", config: "package.json", docs: "README.md", tests: "src\\app.spec.tsx", ui: "layouts/a.json",
  };
  assert.equal(changeClip([]), null);
  const clips = new Set(["sample", "blocked", "done"]);
  for (const [left, file] of Object.entries(examples)) {
    for (const [right, other] of Object.entries(examples)) {
      const clip = changeClip([file, other, file]);
      assert.equal(clip, left === right ? left : [left, right].sort().join("-"));
      clips.add(clip);
    }
  }
  assert.equal(changeClip(["a.md", "b.js", "c.css"]), "files-3");
  for (let n = 1; n <= 11; n++) {
    const clip = changeClip(Array.from({ length: n }, (_, i) => i + ".bin"));
    assert.equal(clip, n > 10 ? "files-many" : "files-" + n);
    clips.add(clip);
  }
  assert.deepEqual(readdirSync("mods/herdr-ru-en/voice").filter(f => f.endsWith(".mp3")).sort(),
    [...clips].map(clip => clip + ".mp3").sort());
  for (const clip of clips) {
    const bytes = readFileSync(audio(clip));
    assert.ok(bytes.length > 10000 && (bytes.subarray(0, 3).toString() === "ID3" || bytes[0] === 255), clip);
  }
});

test("the sidebar opens voice controls in RU and EN, saves mode and respects Herdr's master mute", t => {
  const { cx } = setup(t);
  let overlay;
  host.openOverlay = spec => { overlay = spec; };
  host.props = { footer: true };
  const footer = new Chrome(), menu = new VoiceMenu();
  assert.equal(voiceMode(), "changes");
  assert.ok(renderText(footer, cx).includes("Озвучка"));
  assert.ok(renderText(menu, cx).includes("Прослушать пример"));
  renderButtons(footer, cx).get("voice-options")({}, cx);
  assert.equal(overlay.props.part, "voice");
  renderHandlers(menu, cx, "on_change").get("voice-events")(true, cx);
  assert.equal(voiceMode(), "events");
  renderHandlers({ render: () => languageSwitch({}) }, cx, "on_change").get("language-en")(true, cx);
  assert.ok(renderText(footer, cx).includes("Alerts"));
  assert.ok(renderText(new VoiceMenu(), cx).includes("Russian · Offline"));
  renderHandlers(menu, cx, "on_change").get("voice-off")(true, cx);
  assert.equal(voiceMode(), "off");
  renderButtons(menu, cx).get("voice-sample")({}, cx);
  assert.deepEqual(host.sounds, [audio("sample")]);
  host.soundEnabled = false;
  assert.ok(renderText(footer, cx).includes("Muted"));
  renderButtons(menu, cx).get("voice-sample")({}, cx);
  assert.deepEqual(host.commands, [{ command: "app.settings", args: { section: "alerts" } }]);
  assert.equal(host.sounds.length, 1);
});

test("Git snapshots isolate the project, see repeat edits and deletions, and ignore staging alone", async t => {
  const { space } = setup(t);
  const { root, git, write } = await repo(t, space);
  const folder = join(root, "два слова");
  mkdirSync(folder);
  write("два слова/app.js", "original");
  write("два слова/lost.js", "original");
  await git("add", ".");
  await git("commit", "-qm", "base");
  write("два слова/app.js", "dirty");
  const before = await voiceSnapshot(folder);
  await git("add", ".");
  assert.deepEqual(changedPaths(before, await voiceSnapshot(folder)), []);
  write("два слова/app.js", "dirty again");
  write("два слова/файл [1].md", "changes");
  write("outside.txt", "sibling");
  unlinkSync(join(folder, "lost.js"));
  const after = await voiceSnapshot(folder);
  assert.deepEqual(changedPaths(before, after).sort(), ["два слова/app.js", "два слова/lost.js", "два слова/файл [1].md"]);
  assert.deepEqual(changedPaths(before, { ...after, branch: "another" }), []);
  assert.deepEqual(changedPaths(null, after), []);
});

test("commits in a turn count once, including the first commit and clean trees", async t => {
  const { space } = setup(t);
  const { root, git, write } = await repo(t, space);
  const empty = await voiceSnapshot(root);
  write("app.ts", "before");
  await git("add", ".");
  await git("commit", "-qm", "first");
  assert.deepEqual(changedPaths(empty, await voiceSnapshot(root, empty.head)), ["app.ts"]);
  write("old.css", "already here");
  const before = await voiceSnapshot(root);
  write("app.ts", "after");
  await git("add", ".");
  await git("commit", "-qm", "second");
  const after = await voiceSnapshot(root, before.head);
  assert.deepEqual(changedPaths(before, after), ["app.ts"]);
  const detached = state => ({ ...state, branch: "(detached)" });
  assert.deepEqual(changedPaths(detached(before), detached(after)), []);
});

test("Codex voice only announces edits on observed turns, including focused idle and a question mid-turn", async t => {
  const { cx, space, report } = setup(t);
  const { write } = await repo(t, space);
  write("earlier.md", "old change");
  report("done");
  report("idle");
  report("working");
  await cx.drain();
  write("index.ts", "code");
  report("blocked");
  report("working");
  await cx.drain();
  write("index.test.ts", "tests");
  report("idle");
  report("idle");
  await cx.drain();
  assert.deepEqual(host.sounds, [audio("code-tests")]);
  assert.equal(host.calls.filter(c => c.program === "node").length, 2);
  clock += 6000;
  report("working");
  await cx.drain();
  report("done");
  report("idle");
  await cx.drain();
  assert.equal(host.sounds.length, 1);
  report("working", { app: null, program: { key: "codex" } });
  await cx.drain();
  write("index.ts", "more code");
  report("done");
  report("idle");
  await cx.drain();
  assert.deepEqual(host.sounds, [audio("code-tests"), audio("code")]);
});

test("closed tabs, silent mode and stale completions cannot trigger a late announcement", async t => {
  const { cx, space, report } = setup(t);
  const { write } = await repo(t, space);
  for (const cancel of [() => report(null), () => host.prefs.set(VOICE_KEY, "off"), () => report("working")]) {
    host.prefs.set(VOICE_KEY, "changes");
    report("working");
    await cx.drain();
    write("a.md", String(++clock));
    report("done");
    cancel();
    await cx.drain();
    report(null);
  }
  assert.deepEqual(host.sounds, []);
});

test("automatic summaries skip SSH, remote machines, home sessions, other agents, off and mute", async t => {
  const { cx, space, report } = setup(t);
  space.folder = "/project";
  report("working", { app: "claude-code" });
  space.machine = "remote";
  report("working");
  space.machine = null;
  host.prefs.set("herdr-customs.ru-en.ssh-projects", [{ space: space.id, target: "server" }]);
  report("working");
  host.prefs.clear();
  space.named = false;
  space.folder = "~";
  report("working");
  space.folder = "/project";
  host.prefs.set(VOICE_KEY, "off");
  report("working");
  report("done");
  host.prefs.set(VOICE_KEY, "changes");
  host.soundEnabled = false;
  report("working");
  report("done");
  await cx.drain();
  assert.deepEqual(host.calls, []);
  assert.deepEqual(host.sounds, []);
});

test("event announcements use no Git, queue distinct phrases and let a manual preview take priority", async t => {
  const { cx, report } = setup(t);
  host.prefs.set(VOICE_KEY, "events");
  report("blocked");
  report("working");
  report("blocked");
  report("blocked");
  assert.deepEqual(host.sounds, [audio("blocked")]);
  report("working");
  report("done");
  report("idle");
  assert.equal(host.sounds.length, 1);
  await cx.drain();
  assert.deepEqual(host.sounds, [audio("blocked"), audio("done")]);
  report("working");
  report("blocked");
  speak("sample", cx);
  await cx.drain();
  assert.deepEqual(host.sounds, [audio("blocked"), audio("done"), audio("sample")]);
  assert.deepEqual(host.calls, []);
});

test("the minimized status bar catches transitions without repainting or repeatedly launching Git", async t => {
  const { cx, space } = setup(t);
  const { write } = await repo(t, space);
  t.mock.method(Subscriptions.prototype, "refresh", () => {});
  const timers = new Map();
  cx.timer.every = (ms, fn) => timers.set(ms, fn);
  const bar = new WorkspaceStatus();
  bar.init({}, cx);
  const agent = { address: "t1", space: space.id, app: "codex", status: "working" };
  host.agentList = [agent];
  const tick = () => timers.get(1000)(cx);
  tick();
  await cx.drain();
  assert.equal(host.calls.some(c => c.program === "node"), false);
  host.visible = false;
  tick();
  await cx.drain();
  write("style.css", "body {}");
  tick();
  tick();
  agent.status = "done";
  tick();
  await cx.drain();
  host.visible = true;
  bar.render(cx);
  await cx.drain();
  assert.deepEqual(host.sounds, [audio("ui")]);
  assert.equal(host.calls.filter(c => c.program === "node").length, 2);
});

test("a missing Git repository and a muted waiting clip are silent", async t => {
  const { cx, space, report } = setup(t);
  const { root } = await repo(t, space);
  space.folder = join(root, "gone");
  report("working");
  report("done");
  await cx.drain();
  assert.deepEqual(host.sounds, []);
  speak("code", cx);
  speak("docs", cx);
  host.soundEnabled = false;
  await cx.drain();
  assert.deepEqual(host.sounds, [audio("code")]);
});

test("Night Run activity counts belong to the selected project and cycle through matching panes", t => {
  const { cx, space } = setup(t);
  host.agentList = ["working", "blocked", "blocked", "done", "blocked"].map((status, i) => ({
    status, address: "t" + i, pane: "p" + i, tab: "tab" + i, space: i === 4 ? "other" : space.id, focused: i === 1,
  }));
  const panel = new Agents();
  panel.init({}, cx);
  assert.deepEqual(renderText(panel, cx).filter(label => /^0\d$/.test(label)), ["01", "02", "01"]);
  renderButtons(panel, cx).get("activity-blocked")({}, cx);
  assert.deepEqual(host.commands.at(-1), { command: "pane.focus", args: { pane: "p2" } });
  host.theme = "paper";
  assert.equal(renderButtons(panel, cx).has("activity-blocked"), false);
  host.theme = "herdr-night-run";
  host.layout = { id: "sidebar", size: { px: 44 } };
  assert.equal(renderButtons(panel, cx).has("activity-working"), false);
});
