import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { exec, host, renderButtons, renderHandlers, renderText, taskContext } from "./host.mjs";

const { bundledFile, contextHistory, contextProject, fileKey, resolveSelection, searchFolders, selectedFiles, setSearchFolder, terminalReceipt } =
  await import("../mods/herdr-ru-en/context-files.js");
const { default: ContextPanel } = await import("../mods/herdr-ru-en/context-panel.js");
const { default: Servers } = await import("../mods/herdr-ru-en/servers.js");
const { startAgent } = await import("../mods/herdr-ru-en/launchers.js");
const { selectLanguage } = await import("../mods/herdr-ru-en/language.js");
const { languageSwitch } = await import("../mods/herdr-ru-en/switch.js");
const sshProjectsKey = "herdr-customs.ru-en.ssh-projects";

function workspace(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "herdr-instructions-"));
  const space = { id: "s1", active: true, named: true, folder: join(root, "project"), tabs: [] };
  mkdirSync(space.folder);
  const saved = { ...host };
  Object.assign(host, { spaces: [space], commands: [], prefs: new Map(), appHomeDir: root, focusedState: null,
    closedOverlays: [], terminalsList: [], agentList: [], notifications: [], calls: [] });
  const cx = taskContext(), panel = new ContextPanel();
  panel.init({});
  t.after(() => {
    panel.close();
    for (const key of Object.keys(host)) if (!Object.hasOwn(saved, key)) delete host[key];
    Object.assign(host, saved);
    assert.equal(dirname(realpathSync(root)), realpathSync(tmpdir()));
    rmSync(root, { recursive: true, force: true });
  });
  const write = (file, text) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  };
  const click = (id, view = panel) => {
    const action = renderButtons(view, cx).get(id);
    assert.ok(action, id);
    action({}, cx);
  };
  const check = (file, value = true) => {
    const action = renderHandlers(panel, cx, "on_change").get("context-file-" + fileKey(file));
    assert.ok(action, file.path);
    action(value, cx);
  };
  return { root, cx, panel, space, click, check, write };
}

// Run the actual remote sh command, including the SSH wrapper, in a disposable
// POSIX tree. Git for Windows exposes its drive paths as /c/... inside sh.
const posix = path => path.replaceAll("\\", "/").replace(/^([a-z]):/i, (_, drive) => "/" + drive.toLowerCase());
function server(root) {
  const ssh = { space: "s1", target: "dev@build", folder: posix(root) + "/remote/app", allowAgentSsh: true };
  host.prefs.set(sshProjectsKey, [ssh]);
  const requests = [];
  host.execSsh = async args => {
    assert.equal(args.at(-2), ssh.target);
    const command = args.at(-1);
    requests.push(command);
    // Git Bash also mounts the Windows temporary directory at /tmp. Give
    // $HOME the same spelling as the absolute server paths used by the picker.
    const cwd = "'" + posix(root).replaceAll("'", "'\\''") + "'";
    const env = "export HOME=" + cwd + "/profile CODEX_HOME=" + cwd + "/'custom codex'; ";
    const result = await exec("git", ["-c", "alias.herdr-test-ssh=!" + env + command, "herdr-test-ssh"], { cwd: root });
    result.stdout = result.stdout.replaceAll(root.replaceAll("\\", "/"), posix(root));
    return result;
  };
  return { ssh, requests };
}

test("Herdr rules reach a local CLI in an empty SSH project and can be overridden per host and CLI", async t => {
  const { root, cx, panel, click, check, write } = workspace(t);
  const { ssh, requests } = server(root), project = contextProject();
  const other = { ...project, target: "another-host" };
  mkdirSync(join(root, "remote/app"), { recursive: true });
  const general = bundledFile("software-engineering"), python = bundledFile("python-anti-patterns");
  const texts = [general, python].map(file => {
    const path = join("mods", "herdr-ru-en", "skills", file.path);
    const text = readFileSync(path, "utf8");
    write(path, text);
    return text;
  });
  panel.render(cx); await cx.drain();
  assert.deepEqual(selectedFiles(project, "codex"), []);
  assert.ok(renderText(panel, cx).includes("Правила разработки"));
  panel.filter.set_value("саморевью");
  click("context-preview-" + fileKey(general)); await cx.drain();
  assert.equal(panel.editor.value(), texts[0]);
  click("context-back");
  panel.filter.set_value("");
  click("context-default-" + fileKey(general));
  check(python);
  assert.deepEqual(selectedFiles(project, "codex"), [general, python]);
  assert.deepEqual(selectedFiles(other, "codex"), [general]);
  assert.deepEqual(selectedFiles(project, "claude"), []);
  startAgent("codex", false, cx); await cx.drain();
  const launch = host.commands.find(event => event.command === "tab.new")?.args;
  assert.ok(launch, JSON.stringify(host.notifications));
  const argv = launch.argv;
  const prompt = argv.includes("-LaunchFile") ? JSON.parse(readFileSync(argv.at(-1), "utf8")).args.at(-1) : argv.at(-1);
  for (const text of texts) assert.ok(prompt.includes(JSON.stringify(text)));
  assert.ok(prompt.includes(ssh.target) && prompt.includes(ssh.folder));
  assert.ok(!requests.some(command => command.includes('cat "$1"')), "rules are read from Herdr only");
  assert.deepEqual(contextHistory(project, "codex", { receipt: terminalReceipt({ argv }) })[0].files, [general, python]);

  const switchTo = code => renderHandlers({ render: () => languageSwitch({}) }, cx, "on_change").get("language-" + code)();
  switchTo("en");
  assert.ok(renderText(panel, cx).includes("Engineering and self-review"));
  switchTo("ru");
  assert.ok(renderText(panel, cx).includes("Проверки Python"));
  click("context-selected");
  check(general, false);
  assert.deepEqual(selectedFiles(project, "codex"), [python]);
  assert.deepEqual(selectedFiles(other, "codex"), [general]);
  click("context-choose");
  check(general);
  const extra = { source: "user", path: write("external/SKILL.md", "separate choice") };
  host.pickFiles = () => [extra.path];
  click("context-add"); await cx.drain();
  click("context-default-" + fileKey(general));
  assert.deepEqual(selectedFiles(project, "codex"), [python, extra]);
  assert.deepEqual(selectedFiles(other, "codex"), []);
  assert.ok(!JSON.stringify([...host.prefs]).includes("name: software-engineering"));
});

test("a missing or empty Herdr rule blocks the handoff and a restored rule reaches the idle chat", async t => {
  const { space, cx, panel, click, check, write } = workspace(t);
  const rule = bundledFile("software-engineering"), project = contextProject();
  const path = join("mods", "herdr-ru-en", "skills", rule.path);
  space.tabs = [{ id: "tab1", name: "Codex" }];
  host.focusedState = { space: space.id, tab: "tab1", terminal: "t1" };
  host.terminalsList = [{ address: "t1", created_ms: 100 }];
  host.agentList = [{ address: "t1", space: space.id, tab: "tab1", program: { key: "codex" }, status: "idle" }];
  const sent = [];
  host.hc = async args => { sent.push(args.at(-1)); return { code: 0 }; };
  panel.render(cx); await cx.drain();
  check(rule);
  startAgent("codex", false, cx); await cx.drain();
  assert.deepEqual(host.commands, []);
  assert.match(host.notifications.at(-1).body, /software-engineering/);
  write(path, "\n  ");
  click("context-send"); await cx.drain();
  assert.deepEqual(sent, []);
  assert.deepEqual(contextHistory(project, "codex"), []);
  assert.match(panel.note, /software-engineering/);
  write(path, "Restored rule");
  click("context-send"); await cx.drain();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Restored rule/);
  assert.deepEqual(contextHistory(project, "codex")[0].files, [rule]);
});

test("a local CLI gets only checked SSH instructions from parents, server profile and a browsed sibling", async t => {
  const { root, cx, panel, space, click, check, write } = workspace(t);
  const { ssh, requests } = server(root), project = contextProject();
  const folder = "Общие 'rules' [1] & $HOME";
  const remote = (path, text) => ({ source: "project", path: posix(write(path, text)) });
  write("remote/app/AGENTS.md", "Project not selected");
  const parent = remote("remote/AGENTS.override.md", "Parent not selected");
  const nearby = remote("remote/.agents/skills/parent/SKILL.md", "Parent skill");
  const personal = remote("custom codex/AGENTS.md", "Profile not selected");
  const profileSkill = remote("profile/.agents/skills/ops/SKILL.md", "Profile skill");
  const rules = remote("remote/" + folder + "/AGENTS.md", "Внешние правила");
  const skill = remote("remote/" + folder + "/deploy/SKILL.md", "Read ./runbook.md\n" + "x".repeat(9000));
  write("remote/" + folder + "/node_modules/ignored/SKILL.md", "Dependency");
  const path = rules.path.slice(0, -"/AGENTS.md".length);
  panel.render(cx); await cx.drain();
  assert.deepEqual(panel.errors, {});
  const rows = () => renderHandlers(panel, cx, "on_change");
  for (const file of [parent, nearby, personal, profileSkill]) assert.ok(rows().has("context-file-" + fileKey(file)), file.path);
  assert.ok(!rows().has("context-file-" + fileKey(rules)));
  assert.deepEqual(selectedFiles(project, "codex"), []);
  assert.ok(renderText(panel, cx).includes("Папка на сервере…"));
  let overlay;
  host.openOverlay = spec => { overlay = spec; };
  click("context-add-folder");
  assert.equal(overlay.props.part, "servers");
  const picker = new Servers();
  picker.init({ ...overlay.props, overlay: "pick" }, cx); await cx.drain();
  assert.equal(picker.list?.path, ssh.folder);
  click("folder-up", picker); await cx.drain();
  click("folder-" + folder, picker); await cx.drain();
  assert.equal(picker.list?.path, path);
  assert.deepEqual(picker.list.files, ["AGENTS.md"]);
  assert.ok(renderText(picker, cx).includes("AGENTS.md"));
  click("open-server-folder", picker);
  picker.close();
  assert.deepEqual(host.closedOverlays, ["pick"]);
  assert.deepEqual(host.commands, []);
  assert.deepEqual(searchFolders(project), [path]);
  assert.deepEqual(searchFolders({ ...project, target: "dev@other" }), []);
  assert.deepEqual(searchFolders({ ...project, folder: "/other" }), []);
  panel.render(cx); await cx.drain();
  assert.deepEqual(panel.catalog[path], [rules, skill]);
  assert.ok(!requests.some(command => command.includes("cat ")), "search reads names only");
  check(rules); check(skill); check(profileSkill);
  click("context-selected");
  assert.equal(rows().size, 3);
  assert.deepEqual(selectedFiles(project, "claude"), []);
  click("context-preview-" + fileKey(rules)); await cx.drain();
  assert.equal(panel.editor.value(), "Внешние правила");
  click("context-back");
  selectLanguage("en");
  assert.ok(renderText(panel, cx).includes("Selected · 3"));
  assert.ok(renderText(panel, cx).includes(ssh.target + " · " + rules.path));
  write("remote/" + folder + "/AGENTS.md", "Updated remote rules");
  startAgent("codex", false, cx); await cx.drain();
  const launch = host.commands.find(event => event.command === "tab.new")?.args;
  assert.ok(launch, JSON.stringify(host.notifications));
  assert.ok(launch.folder.startsWith(root + "/data/ssh-workspaces/"));
  const { argv } = launch;
  const prompt = argv.includes("-LaunchFile") ? JSON.parse(readFileSync(argv.at(-1), "utf8")).args.at(-1) : argv.at(-1);
  for (const expected of [ssh.target, ssh.folder, rules.path, skill.path, "Updated remote rules", "Profile skill",
    "via SSH", "outside the project", '"location":"SSH project"']) assert.ok(prompt.includes(expected), expected);
  assert.doesNotMatch(prompt, /not selected|Внешние правила|runbook|Parent skill|Dependency/);
  assert.ok(terminalReceipt({ argv }));
  space.tabs = [{ id: "tab1", name: "Codex" }];
  host.focusedState = { space: space.id, tab: "tab1", terminal: "t1" };
  host.terminalsList = [{ address: "t1", created_ms: 100, argv }];
  host.agentList = [{ address: "t1", space: space.id, tab: "tab1", program: { key: "codex" }, status: "idle" }];
  check(skill, false);
  click("context-last");
  assert.ok(renderText(panel, cx).includes(ssh.target + " · " + skill.path));
  click("context-choose");
  check(parent);
  const sent = [];
  host.hc = async args => { sent.push(args); return { code: 0 }; };
  click("context-send"); await cx.drain();
  assert.deepEqual(sent[0].slice(0, -1), ["send", "--if", "idle", "--", "t1"]);
  assert.ok(sent[0].at(-1).includes(parent.path));
  assert.ok(!sent[0].at(-1).includes(skill.path));
  assert.ok(!JSON.stringify([...host.prefs]).includes("Updated remote rules"));
});

test("overlapping search folders refresh independently, persist across panels and never change agent choices", async t => {
  const { root, cx, panel, click, check, write } = workspace(t);
  const project = contextProject();
  const first = write("library/sub/AGENTS.md", "First");
  const file = { source: "user", path: first };
  const row = "context-file-" + fileKey(file);
  const library = join(root, "library"), sub = dirname(first);
  host.pickFolder = () => library;
  panel.render(cx); await cx.drain();
  click("context-add-folder"); await cx.drain();
  panel.render(cx); await cx.drain();
  assert.deepEqual(searchFolders(project), [library]);
  check(file);
  setSearchFolder(project, library + "/", true);
  setSearchFolder(project, sub, true);
  assert.deepEqual(searchFolders(project), [sub, library]);
  const second = new ContextPanel();
  second.init({ agent: "claude", project });
  t.after(() => second.close());
  second.render(cx); await cx.drain();
  assert.ok(renderHandlers(second, cx, "on_change").has(row));
  assert.deepEqual(selectedFiles(project, "claude"), []);
  const added = write("library/deep/SKILL.md", "New");
  const addedRow = "context-file-" + fileKey({ source: "user", path: added });
  click("context-refresh"); await cx.drain();
  assert.ok(renderHandlers(panel, cx, "on_change").has(addedRow));
  assert.equal(selectedFiles(project, "codex").length, 1);
  host.pickFiles = () => [first];
  click("context-add"); await cx.drain();
  assert.equal(selectedFiles(project, "codex").length, 1);
  click("context-remove-" + sub);
  click("context-remove-" + library);
  assert.deepEqual(searchFolders(project), []);
  assert.ok(!renderHandlers(second, cx, "on_change").has(row));
  assert.ok(!renderHandlers(panel, cx, "on_change").has(addedRow));
  assert.ok(renderHandlers(panel, cx, "on_change").has(row));
  check(file, false);
  assert.deepEqual(selectedFiles(project, "codex"), []);
  assert.equal(readFileSync(first, "utf8"), "First");
});

test("the server picker resolves home-relative paths, rejects a whole volume and recovers after an error", async t => {
  const { root, cx, panel, click, write } = workspace(t);
  const { ssh } = server(root), project = contextProject();
  write("remote/app/AGENTS.md", "");
  const file = posix(write("profile/my docs/AGENTS.md", "Remote"));
  let picker;
  host.openOverlay = ({ props }) => { picker = new Servers(); picker.init(props, cx); };
  panel.render(cx);
  panel.filter.set_value("~/my docs");
  click("context-add-folder"); await cx.drain();
  assert.equal(picker.list?.path, posix(root) + "/profile/my docs");
  click("folder-home", picker); await cx.drain();
  assert.equal(picker.list?.path, posix(root) + "/profile");
  picker.address.set_value(ssh.folder + "/missing");
  click("folder-go", picker); await cx.drain();
  assert.ok(picker.error);
  click("open-server-folder", picker);
  assert.deepEqual(searchFolders(project), []);
  picker.address.set_value("~/my docs");
  click("folder-go", picker); await cx.drain();
  click("open-server-folder", picker);
  picker.close();
  panel.render(cx); await cx.drain();
  assert.ok(renderHandlers(panel, cx, "on_change").has("context-file-" + fileKey({ source: "project", path: file })));
  panel.filter.set_value("~/my docs/AGENTS.md");
  click("context-add-path"); await cx.drain();
  assert.deepEqual(selectedFiles(project, "codex"), [{ source: "project", path: file }]);
  assert.equal(panel.filter.value(), "");
  for (const invalid of ["/", "/srv/../", ".", "", "not/absolute", "/bad\0dir", "C:\\", "///"]) {
    assert.throws(() => setSearchFolder(project, invalid, true));
  }
  assert.deepEqual(searchFolders(project), [posix(root) + "/profile/my docs"]);
});

test("an obsolete SSH scan cannot repopulate a removed folder or another project", async t => {
  const { cx, panel, click } = workspace(t);
  const ssh = { space: "s1", target: "test-host", folder: "/app" };
  host.prefs.set(sshProjectsKey, [ssh]);
  const pending = Promise.withResolvers();
  const ok = text => ({ code: 0, stdout: "herdr-ssh-output\0" + text, stderr: "" });
  host.execSsh = async args => args.at(-1).includes("/delayed") ? pending.promise : ok("");
  const project = contextProject();
  setSearchFolder(project, "/delayed", true);
  panel.render(cx);
  await Promise.resolve();
  click("context-remove-/delayed");
  panel.render(cx);
  pending.resolve(ok("./lost/AGENTS.md\0"));
  await cx.drain();
  assert.ok(!panel.catalog["/delayed"]);
  assert.deepEqual(panel.errors, {});
  const next = Promise.withResolvers();
  host.execSsh = async args => args.at(-1).includes("/old") ? next.promise : ok("");
  setSearchFolder(project, "/old", true);
  panel.render(cx);
  await Promise.resolve();
  host.prefs.set(sshProjectsKey, [{ ...ssh, target: "other-host" }]);
  panel.render(cx);
  next.resolve(ok("./AGENTS.md\0"));
  await cx.drain();
  assert.deepEqual(panel.folders, []);
  assert.ok(!panel.catalog["/old"]);
});

test("a partial server listing keeps complete paths searchable past the first page", async t => {
  const { cx, panel, click, check } = workspace(t);
  host.prefs.set(sshProjectsKey, [{ space: "s1", target: "builder", folder: "/app" }]);
  const project = contextProject(), folder = "/library";
  setSearchFolder(project, folder, true);
  const names = Array.from({ length: 130 }, (_, i) => "./task-" + (100 + i) + "/SKILL.md\0").join("");
  host.execSsh = async args => args.at(-1).includes(folder)
    ? { code: 1, stdout: "herdr-ssh-output\0" + names + "./cut/AGENTS.md", stderr: "find: restricted: Permission denied" }
    : { code: 0, stdout: "herdr-ssh-output\0", stderr: "" };
  panel.render(cx); await cx.drain();
  const last = { source: "project", path: "/library/task-229/SKILL.md" };
  const hasLast = () => renderHandlers(panel, cx, "on_change").has("context-file-" + fileKey(last));
  assert.equal(panel.catalog[folder].length, 130);
  assert.ok(renderText(panel, cx).some(label => label.includes("Permission denied")));
  assert.ok(!hasLast());
  panel.filter.set_value("task-229");
  assert.ok(hasLast());
  panel.filter.set_value("");
  click("context-more-/library");
  assert.ok(hasLast());
  check(last);
  assert.deepEqual(selectedFiles(project, "codex"), [last]);
});

test("the workstation and SSH host can have the same instruction path without sharing content or permissions", async t => {
  const { cx, panel, click, check, write } = workspace(t);
  const ssh = { space: "s1", target: "builder", folder: "/srv/code", allowAgentSsh: false };
  host.prefs.set(sshProjectsKey, [ssh]);
  const project = contextProject(), path = write("docs/AGENTS.md", "Local copy").replaceAll("\\", "/");
  const local = { source: "user", path }, remote = { source: "project", path };
  const reads = [];
  host.execSsh = async args => {
    const command = args.at(-1);
    if (command.includes('cat "$1"')) reads.push(command);
    const output = command.includes("CODEX_HOME") ? path + "\0" : command.includes('cat "$1"') ? "Server copy" : "";
    return { code: 0, stdout: "herdr-ssh-output\0" + output, stderr: "" };
  };
  host.pickFiles = () => [path];
  panel.render(cx); await cx.drain();
  click("context-add"); await cx.drain();
  check(remote);
  assert.deepEqual(selectedFiles(project, "codex"), [local, remote]);
  startAgent("codex", false, cx); await cx.drain();
  assert.match(host.notifications.at(-1).body, /SSH/);
  assert.deepEqual(host.commands, []);
  assert.equal(reads.length, 0);
  host.prefs.set(sshProjectsKey, [{ ...ssh, allowAgentSsh: true }]);
  const { context } = await resolveSelection(project, { codex: [local, remote], claude: [remote] });
  assert.deepEqual(context.files, [
    { path, location: "agent machine", text: "Local copy" },
    { path, location: "SSH project", text: "Server copy" },
  ]);
  assert.deepEqual(context.byAgent, { codex: [0, 1], claude: [1] });
  assert.equal(reads.length, 1);
});

test("large SSH selections limit concurrent connections without reordering files", async t => {
  workspace(t);
  const project = { target: "builder", folder: "/srv/app" };
  const files = Array.from({ length: 11 }, (_, i) => ({ source: "project", path: "/extra/" + i + "/SKILL.md" }));
  let active = 0, peak = 0;
  host.execSsh = async args => {
    const path = files.find(file => args.at(-1).includes(file.path)).path;
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return { code: 0, stdout: "herdr-ssh-output\0" + path, stderr: "" };
  };
  const { context } = await resolveSelection(project, { codex: files });
  assert.ok(peak > 0 && peak <= 4);
  assert.deepEqual(context.files.map(file => file.text), files.map(file => file.path));
});

test("the normal server picker still opens a project, while a Herdr machine resolves external files on that machine", async t => {
  const { cx, space, click } = workspace(t);
  const machine = "builder", folder = "/work/app";
  host.execOnMachine = async (on, program) => {
    assert.equal(on, machine);
    if (program === "sh") return { code: 0, stdout: "herdr-folders\0/work/app\0src\0tests\0", stderr: "" };
    assert.equal(program, "git");
    return { code: 0, stdout: "./AGENTS.md\0", stderr: "" };
  };
  const picker = new Servers();
  picker.init({ overlay: "project-picker" }, cx);
  picker.choose({ machine }, cx); await cx.drain();
  assert.deepEqual(picker.list.names, ["src", "tests"]);
  assert.ok(!renderButtons(picker, cx).has("folder-home"));
  click("open-server-folder", picker);
  picker.close();
  assert.deepEqual(host.commands, [{ command: "space.new", args: { name: "app", folder, machine } }]);
  Object.assign(space, { machine, folder });
  const project = contextProject();
  assert.deepEqual(searchFolders(project), []);
  setSearchFolder(project, "/policy", true);
  const panel = new ContextPanel();
  panel.init({ project });
  panel.render(cx); await cx.drain();
  const [file] = panel.catalog["/policy"];
  assert.deepEqual(file, { source: "user", path: "/policy/AGENTS.md" });
  host.readOnMachine = async (on, path) => {
    assert.deepEqual([on, path], [machine, file.path]);
    return "Machine rules";
  };
  click("context-preview-" + fileKey(file), panel); await cx.drain();
  assert.equal(panel.editor.value(), "Machine rules");
  panel.close();
});
