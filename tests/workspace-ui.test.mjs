import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { host, renderButtons, renderHandlers, renderText, taskContext } from "./host.mjs";

const { default: Tabs, PanelMenu } = await import("../mods/herdr-ru-en/tabs.js");
const { default: Welcome } = await import("../mods/herdr-ru-en/welcome.js");
const { default: Agents, activityGroups } = await import("../mods/herdr-ru-en/agents.js");
const { default: Spaces, markInk } = await import("../mods/herdr-ru-en/spaces.js");
const { default: Status, Subscriptions, quotaSummary, resetQuotaCache, statusLayout } = await import("../mods/herdr-ru-en/workspace-status.js");
const { default: NewMenu } = await import("../mods/herdr-ru-en/new-menu.js");
const { diffScale, diffTotals, diffWidths, levelColor, windowLeft, projectActivity } = await import("../mods/herdr-ru-en/infographics.js");
const { agentTitle, findBlock, isPanelVisible, leadPanes, toggleSidebar } = await import("../mods/herdr-ru-en/workspace-ui.js");
const { selectLanguage, language, tr } = await import("../mods/herdr-ru-en/language.js");
const { agentLaunchCatalog } = await import("../mods/herdr-ru-en/agent-settings.js");
const { formatShortcut, globalShortcut, shortcut } = await import("../mods/herdr-ru-en/shortcuts.js");
const { inspectCheckout, openWorktree } = await import("../mods/herdr-ru-en/projects.js");
const { sourceState, syncSyntax } = await import("../mods/herdr-ru-en/source-view.js");

const json = path => JSON.parse(readFileSync(new URL("../" + path, import.meta.url), "utf8"));
function fixture(t) {
  const prior = { ...host };
  t.after(() => {
    for (const key of Object.keys(host)) if (!(key in prior)) delete host[key];
    Object.assign(host, prior);
  });
  const overlays = [];
  const space = { id: "p", name: "Проект 🌿", named: true, active: true, folder: "/work/Проект 🌿",
    tabs: [{ id: "t1", named: true, active: true, name: "Проект 🌿" }] };
  Object.assign(host, {
    space, spaces: null, agentList: [], terminalsList: [], prefs: new Map(), commands: [], calls: [],
    machineList: [], layout: json("layouts/herdr-ru-en.json"), windowInfo: { platform: "windows", buttons: true },
    zoom: 1, props: null, panes: [], theme: "herdr-night-run", colors: json("themes/herdr-night-run.json").colors,
    openOverlay: spec => overlays.push(spec), closedOverlays: [], keymap: [],
  });
  return { space, overlays, cx: taskContext(), sidebar: findBlock(host.layout, "sidebar") };
}

test("welcome waits for Core and does not lose the saved panel during empty startup", t => {
  const { space, cx, overlays } = fixture(t);
  const tabs = new Tabs();
  tabs.init();
  const panel = findBlock(host.layout, "panel"), stage = findBlock(host.layout, "stage");
  panel.hidden = false;
  host.spaces = [];
  host.machineList = [{ name: null, layout: "loading" }];
  assert.equal(language(), "ru");
  assert.equal(renderButtons(tabs, cx).has("tab-new"), false);
  assert.deepEqual(host.commands, []);
  host.machineList[0].layout = "ready";
  renderButtons(tabs, cx);
  assert.deepEqual(host.commands.splice(0), [
    { command: "layout.select", args: { stack: "stage", child: "welcome" } },
    { command: "layout.hide", args: { id: "agents" } },
    { command: "layout.hide", args: { id: "panel" } },
  ]);
  panel.hidden = true;
  stage.active = "welcome";
  findBlock(host.layout, "agents").hidden = true;
  const welcome = new Welcome();
  assert.ok(renderText(welcome, cx).includes("Открыть папку"));
  renderButtons(welcome, cx).get("welcome-server")({}, cx);
  assert.equal(overlays.pop().props.part, "servers");
  renderHandlers(tabs, cx, "on_change").get("language-en")(true, cx);
  assert.ok(renderText(welcome, cx).includes("Open folder"));
  assert.deepEqual(host.commands, []);
  host.spaces = [space];
  panel.hidden = false;
  assert.ok(renderButtons(tabs, cx).has("tab-new"));
  assert.ok(!host.commands.some(cmd => cmd.command === "layout.hide"), "the panel opened with the project stays open");
  assert.deepEqual(host.commands[0].args, { stack: "stage", child: "main" });
  assert.deepEqual(host.commands[1], { command: "layout.show", args: { id: "agents" } });
  tabs.close();
});

test("tab strip adapts to actual space, keeps the window controls and opens every side panel", t => {
  const { cx, overlays } = fixture(t);
  const tabs = new Tabs();
  tabs.init();
  const resize = renderHandlers(tabs, cx, "on_size_change").get("bilingual-tab-bar");
  const controls = () => renderButtons(tabs, cx);
  assert.ok(renderText(tabs, cx).includes("Запуск"));
  host.zoom = 1.5;
  resize({ width: 900 }, cx);
  assert.ok(!renderText(tabs, cx).includes("Файлы"));
  assert.ok(controls().has("panel-files"));
  resize({ width: 525 }, cx);
  const small = controls();
  for (const id of ["panels", "tab-new", "minimize", "maximize", "close-window"]) assert.ok(small.has(id), id);
  small.get("panels")({}, cx);
  host.props = { ...overlays.pop().props, overlay: "small" };
  assert.equal(host.props.part, "panelMenu");
  const menu = new PanelMenu();
  for (const child of ["files", "changes", "context"]) {
    renderButtons(menu, cx).get("panel-" + child)({}, cx);
    assert.deepEqual(host.commands.splice(0), [
      { command: "layout.select", args: { stack: "panel-body", child } },
      { command: "layout.show", args: { id: "panel" } },
    ]);
  }
  host.props.active = "changes";
  renderButtons(menu, cx).get("panel-changes")({}, cx);
  assert.equal(host.commands.pop().command, "layout.hide");
  tabs.close();
});

test("sidebar toggles by current width, remembers a custom width and recovers from an invalid saved rail", t => {
  const { sidebar } = fixture(t);
  sidebar.size.px = 321;
  toggleSidebar();
  assert.equal(host.commands.pop().args.px, 48);
  sidebar.size.px = 48;
  toggleSidebar();
  assert.equal(host.commands.pop().args.px, 321);
  host.prefs.set("sidebar.width", 44);
  toggleSidebar();
  assert.equal(host.commands.pop().args.px, 268);
});

test("project names only acquire a second line when paths would be ambiguous", t => {
  const { space, cx } = fixture(t);
  const panel = new Spaces();
  panel.init({}, cx);
  assert.ok(!renderText(panel, cx).includes(space.folder));
  const other = { ...space, active: false, id: "q", folder: "/other/Проект 🌿", tabs: [] };
  host.spaces = [space, other];
  panel.shown.add(other.id);
  for (const lang of ["ru", "en"]) {
    selectLanguage(lang);
    const text = renderText(panel, cx);
    assert.ok(text.includes(space.folder) && text.includes(other.folder));
    assert.equal(text.filter(item => item === space.name).length, 2);
  }
  panel.close();
});

test("tab and agent labels prefer a live title while preserving emoji, named tabs and paths", () => {
  const [shell, agent] = [
    { tab: "t", terminal: "1", focused: true, program: { shell: true } },
    { tab: "t", terminal: "2", title: "[ ! ] 🟢 Тесты", program: { agent: true, name: "Codex", key: "codex" } },
  ];
  assert.equal(leadPanes([shell, agent]).get("t"), agent);
  assert.equal(agentTitle({ name: "Codex", named: true }, agent), "🟢 Тесты");
  assert.equal(agentTitle({ name: "/user/my.js", named: true }, agent), "/user/my.js");
  assert.equal(agentTitle({ name: "1" }, { ...agent, title: "~/work/status" }), "Codex");
});

test("only populated status groups appear and pending tabs never count as idle", t => {
  const { space, cx } = fixture(t);
  const reports = ["working", "idle", "working", "blocked"].map((status, i) => ({
    address: "t" + i, status, space: space.id, tab: "r" + i, pane: "p" + i, focused: i === 2, program: { name: "Codex" },
  }));
  const pending = [{ id: "u", name: "AGY", named: true }, { id: "v", name: "Claude", named: true }];
  assert.deepEqual(activityGroups(reports, pending).map(({ state, count }) => [state, count]),
    [["blocked", 1], ["working", 2], ["idle", 1], ["unknown", 2]]);
  host.agentList = [...reports, { ...reports[3], address: "z", space: "other" }];
  space.tabs = pending;
  const panel = new Agents();
  panel.init({}, cx);
  const controls = () => renderButtons(panel, cx);
  assert.ok(!controls().has("activity-done"));
  controls().get("activity-working")({}, cx);
  assert.deepEqual(host.commands.pop(), { command: "pane.focus", args: { pane: "p0" } });
  controls().get("activity-unknown")({}, cx);
  assert.deepEqual(host.commands.pop(), { command: "tab.select", args: { id: "u" } });
  pending[0].active = true;
  controls().get("activity-unknown")({}, cx);
  assert.deepEqual(host.commands.pop().args, { id: "v" });
  assert.equal(controls().has("ag-z"), false);
  selectLanguage("en");
  assert.ok(renderText(panel, cx).includes("No status"));
});

test("an empty project offers the existing launcher, without a zero chart or a second agent catalog", t => {
  const { cx, overlays } = fixture(t);
  const agents = new Agents();
  agents.init({}, cx);
  const text = renderText(agents, cx);
  assert.ok(text.includes("Запустить агента") && !text.includes("0"));
  renderButtons(agents, cx).get("start-agent")({}, cx);
  assert.equal(overlays[0].props.part, "newMenu");
  assert.deepEqual(host.commands, []);
});

test("agent discovery preserves digit positions, discovered commands and explicit empty Core results", async t => {
  const { cx, space } = fixture(t);
  const discovered = [
    { key: "extra", installed: true }, { key: "claude", installed: true },
    { key: "antigravity", installed: true, run: ["wrapper"] }, { key: "agy", installed: true },
  ];
  const menu = agentLaunchCatalog(discovered);
  assert.deepEqual(menu.launchable.map(agent => agent.key || agent.id), ["codex", "antigravity", "deepseek", "claude", "extra"]);
  assert.deepEqual(menu.launchable[1].run, ["wrapper"]);
  space.machine = "builder";
  host.knownAgents = () => [];
  const picker = new NewMenu();
  picker.init({}, cx);
  assert.ok(renderText(picker, cx).includes(tr("Checking installed agents…")));
  await cx.drain();
  assert.ok(renderText(picker, cx).includes(tr("No installed agents found")));
  assert.ok(!renderButtons(picker, cx).has("codex"));
  picker.close();
});

test("worktree dialogs use the checked project on the selected machine and reject stale folders and SSH", async t => {
  const { space, overlays } = fixture(t);
  space.machine = "build";
  host.panes = [{ tab: "other", focused: true, cwd: "/different" }];
  host.execOnMachine = async (on, program) => {
    assert.equal(on, "build");
    assert.equal(program, "git");
    return { code: 0, stdout: "/work/abc\n/work/abc/.git\n" };
  };
  const git = await inspectCheckout(space);
  assert.equal(git.linked, false);
  openWorktree(git, "new");
  assert.equal(overlays[0].props.folder, space.folder);
  openWorktree(git, "remove");
  space.folder = "/elsewhere";
  openWorktree(git, "open");
  assert.equal(overlays.length, 1);
  space.machine = null;
  host.prefs.set("herdr-customs.ru-en.ssh-projects", [{ space: space.id, folder: "/ssh", target: "test" }]);
  assert.equal(await inspectCheckout(space), null);
  assert.equal(host.calls.length, 1);
});

test("keyboard hints honor scope, custom split directions, Russian layouts and native modifier order", t => {
  fixture(t);
  host.keymap = [
    { section: "terminal", action: "app.palette", keys: "f4" },
    { section: "global", action: "app.palette", keys: "ctrl-shift-з" },
    { section: "global", action: "app.palette", keys: "shift-ctrl-p" },
    { section: "global", action: "pane.split:down", keys: "ctrl-shift-e" },
  ];
  assert.equal(globalShortcut("app.palette"), "Ctrl+Shift+P");
  assert.equal(globalShortcut("unbound"), "");
  assert.equal(shortcut("pane.split", { direction: "down" }), "Ctrl+Shift+E");
  assert.equal(formatShortcut("ctrl--", false), "Ctrl+-");
  assert.equal(formatShortcut("secondary-k secondary-f", true), "⌘K, ⌘F");
});

test("diff proportions use one linear scale and retain a minority of either sign", () => {
  const scale = diffScale([{ add: 12, del: 1 }, { add: 0, del: 92 }, { path: "untracked" }]);
  assert.equal(scale, 92);
  assert.deepEqual(diffWidths(23, 23, scale), { add: 12, del: 11 });
  assert.deepEqual(diffWidths(0, 0, scale), { add: 0, del: 0 });
  for (const add of [0, 1, 5, 90, 100000]) for (const del of [0, 1, 2, 99999]) {
    const bar = diffWidths(add, del, Math.max(scale, add + del));
    assert.equal(bar.add > 0, add > 0);
    assert.equal(bar.del > 0, del > 0);
    assert.ok(bar.add + bar.del <= 46);
  }
  const tracked = { add: 5, del: 3 };
  assert.deepEqual(diffTotals({ count: 2, files: [tracked, tracked] }), { add: 10, del: 6 });
  assert.equal(diffTotals({ count: 3, files: [tracked, tracked] }), null);
  assert.equal(diffTotals({ count: 2, files: [tracked, { fresh: true }] }), null);
  assert.equal(diffTotals({ count: 1, files: [{ ...tracked, binary: true }] }), null);
});

test("quotas prioritize the scarcest valid percentage and never compare it with a monetary balance", () => {
  const data = {
    codex: { value: { state: "ok", rows: [{ left: 61 }, { left: 19 }, { left: NaN }] } },
    agy: { value: { state: "ok", rows: [{ left: -1 }, { left: 0.1 }, { left: null }] } },
    deepseek: { value: { state: "ok", balances: [{ currency: "USD", amount: "0.01" }] } },
    claude: { value: { state: "signin" } },
  };
  assert.deepEqual(quotaSummary(data, 800).map(c => [c.agent.id, c.summary]),
    [["codex", "19%"], ["agy", "<1%"], ["deepseek", "0.01 USD"]]);
  assert.deepEqual(quotaSummary(data, 312).map(c => c.agent.id), ["agy"]);
  assert.deepEqual(quotaSummary(data, 204), []);
  assert.deepEqual(quotaSummary({ codex: { value: { state: "ok" } } }, 800), []);
  assert.equal(windowLeft({ minutes: 60, reset: 8100 }, 6300000), 50);
  assert.equal(windowLeft({ minutes: 60, reset: 900 }, 6300000), 0);
  assert.equal(windowLeft({ minutes: 0, reset: 8100 }, 6300000), null);
  const theme = { dim: "disabled", blocked: "low", ansi1: "critical", done: "normal" };
  assert.deepEqual([NaN, 0, 10, 11, 25, 26, 100].map(n => levelColor(theme, n)),
    ["disabled", "critical", "critical", "low", "low", "normal", "normal"]);
});

test("footer keeps a direct link to unavailable services without repeating agents or leaking a local branch into SSH", t => {
  const { space, overlays, cx } = fixture(t);
  const quotaData = Object.fromEntries(["codex", "agy", "deepseek", "claude"]
    .map(id => [id, { at: Date.now(), value: { state: "unknown" } }]));
  host.prefs.set("herdr-customs.ru-en.ssh-projects", [{ space: space.id, folder: "/ssh", target: "test" }]);
  space.branch = "local-only";
  host.keymap = [{ section: "global", action: "app.palette", keys: "ctrl-shift-p" }];
  const bar = new Status();
  bar.init({ quotaData }, cx);
  bar.quotas.width = 1000;
  const text = renderText(bar, cx);
  assert.ok(text.includes("Лимиты") && text.includes("test") && text.includes("Ctrl+Shift+P"));
  assert.ok(!text.includes("local-only") && !text.includes("нет данных") && !text.includes("Codex"));
  renderButtons(bar, cx).get("all-quotas")({}, cx);
  const detail = new Subscriptions(overlays.pop().props, cx);
  const popup = { render: () => detail.panel() };
  assert.equal(renderText(popup, cx).filter(label => label === "нет данных").length, 4);
  selectLanguage("en");
  assert.ok(renderText(popup, cx).includes("unavailable"));
  assert.deepEqual(host.calls, []);
});

test("theme refresh preserves source, caret, search and an edited buffer's native undo state", async t => {
  const { cx } = fixture(t);
  const text = "const город = 'Тверь';";
  let edits = 0;
  const state = sourceState("route.js", { value: text }, () => { edits++; });
  state.set_selected_range({ start: 6, end: 11 });
  const find = { query: "город" }, editor = { code: state, find };
  host.colors = { background: "#ffffff" };
  syncSyntax(editor, cx, host.colors);
  assert.equal(editor.code, state, "do not allocate a native editor inside render");
  await cx.drain();
  assert.notEqual(editor.code, state);
  assert.deepEqual(editor.code.selected_range(), { start: 6, end: 11 });
  assert.equal(editor.code.value(), text);
  assert.equal(editor.find, find);
  assert.equal(edits, 0);
  const updated = editor.code;
  host.colors = { background: "#000000" };
  syncSyntax(editor, cx, host.colors);
  updated.emit("change", cx);
  await cx.drain();
  assert.equal(editor.code, updated);
  assert.equal(edits, 1);
});

test("Night Run retains contrast for text, active controls, alerts and project initials", () => {
  const theme = json("themes/herdr-night-run.json");
  const t = { ...theme, ...theme.colors };
  function light(color) {
    const [r, g, b] = color.slice(1).match(/../g).map(hex => {
      const component = parseInt(hex, 16) / 255;
      return component < 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const ratio = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  for (const bg of ["background", "surface", "popover", "chrome", "selected", "hover"]) {
    for (const fg of ["foreground", "muted", "dim", "accent", "working", "done", "blocked", "idle"]) {
      assert.ok(ratio(t[fg], t[bg]) >= 4.5, fg + " on " + bg + " = " + ratio(t[fg], t[bg]));
    }
  }
  assert.ok(ratio(t.solid, t.solid_foreground) >= 4.5);
  for (const mark of ["#22a99a", "#5b8def", "#8b7cf6", "#e3814f", "#3fae6a", "#d9649a", "#161b25", "#f3f5fd"]) {
    assert.ok(ratio(markInk(mark), mark) >= 4.5, mark);
  }
});

test("each panel can load independently without a cycle in the native module graph", () => {
  const base = new URL("../mods/herdr-ru-en/", import.meta.url);
  const loaded = new Set(), stack = [];
  function visit(file) {
    if (loaded.has(file)) return;
    assert.ok(!stack.includes(file), [...stack, file].join(" → "));
    stack.push(file);
    const code = readFileSync(new URL(file, base), "utf8");
    // Only the mod's static ES imports and reexports participate in QuickJS linking.
    for (const [, target] of code.matchAll(/^(?:import|export)\s+(?:[^;'"]*?\s+from\s+)?["']\.\/([^"']+\.js)["']/gm)) visit(target);
    stack.pop();
    loaded.add(file);
  }
  for (const file of readdirSync(base).filter(file => file.endsWith(".js"))) visit(file);
});

test("pinned helpers are listed once and keyboard navigation reveals a folded parent", t => {
  const { space, cx } = fixture(t);
  const panel = new Agents();
  panel.init({}, cx);
  host.agentList = ["a", "b", "c"].map((address, i) => ({
    address, space: space.id, pane: "p" + i, tab: "t" + i, status: "working", pinned: i === 1,
    program: { name: "Codex" }, seq: i,
  }));
  host.terminalsList = [
    { state: "live", address: "b", parent: "a" }, { state: "live", address: "c", parent: "b" },
  ];
  const visible = () => renderButtons(panel, cx);
  assert.ok(visible().has("ag-b"));
  assert.ok(!visible().has("sub-b"));
  assert.ok(visible().has("sub-c"));
  visible().get("fold-b")({}, { ...cx, stop_propagation() {} });
  assert.ok(!visible().has("sub-c"));
  host.agentList[2].focused = true;
  assert.ok(visible().has("sub-c"));
  assert.ok(panel.activeAt >= 0);
  panel.close();
});

test("a narrow side panel uses the work area and yields to a selected tab without changing divider weights", t => {
  const { cx, space } = fixture(t);
  const tabs = new Tabs();
  tabs.init();
  const panel = findBlock(host.layout, "panel"), stage = findBlock(host.layout, "stage");
  panel.hidden = false;
  const resize = renderHandlers(tabs, cx, "on_size_change").get("bilingual-tab-bar");
  resize({ width: 468 }, cx);
  renderText(tabs, cx);
  assert.deepEqual(host.commands.splice(0), [{ command: "layout.hide", args: { id: "stage" } }]);
  stage.hidden = true;
  resize({ width: 590 }, cx);
  renderText(tabs, cx);
  assert.deepEqual(host.commands.splice(0), [{ command: "layout.show", args: { id: "stage" } }]);
  resize({ width: 468 }, cx);
  space.tabs[0].active = false;
  space.tabs.push({ id: "new", name: "test", active: true });
  renderText(tabs, cx);
  assert.deepEqual(host.commands.splice(0), [
    { command: "layout.hide", args: { id: "panel" } }, { command: "layout.show", args: { id: "stage" } },
  ]);
  tabs.close();
});

test("hiding the sidebar with a host shortcut leaves a way back in the tab strip", t => {
  const { sidebar, cx } = fixture(t);
  const tabs = new Tabs();
  tabs.init();
  sidebar.hidden = true;
  renderButtons(tabs, cx).get("restore-sidebar")({}, cx);
  assert.deepEqual(host.commands.pop(), { command: "layout.show", args: { id: "sidebar" } });
  tabs.close();
});

test("opening a project shows its name immediately even before Git answers", t => {
  const { space, cx } = fixture(t);
  host.spaces = [];
  const projects = new Spaces();
  projects.init({}, cx);
  host.spaces = [space];
  assert.ok(renderText(projects, cx).includes(space.name));
  projects.close();
});

test("each project has its own dots, working fraction and overflow, including the selected project", t => {
  const { space, cx, sidebar } = fixture(t);
  const another = { ...space, id: "q", active: false, name: "Other", tabs: [] };
  space.tabs.push({ id: "pending", name: "Claude", named: true });
  host.spaces = [space, another];
  host.agentList = ["working", "done", "blocked", "working", "idle"].map((status, i) =>
    ({ tab: "t" + (i + 1), status, space: space.id }));
  host.agentList.push({ space: "q", status: "working", tab: "a" });
  const panel = new Spaces();
  panel.init({}, cx);
  const text = renderText(panel, cx);
  assert.ok(text.includes("2/6") && text.includes("1/1") && text.includes("+2"));
  assert.deepEqual(panel.activity.get("p").counts, { working: 2, done: 1, blocked: 1, idle: 1, unknown: 1 });
  assert.equal(panel.activity.get("p").state, "blocked");
  assert.ok(panel.projectHint(space, space.name).includes("6 агентов"));
  selectLanguage("en");
  sidebar.size.px = 48;
  assert.ok(!renderText(panel, cx).includes("2/6"));
  assert.ok(panel.projectHint(space, space.name).includes("Working 2"));
  assert.ok(panel.projectHint(space, space.name).includes("No status 1"));
  assert.equal(projectActivity(another, []), null);
  panel.close();
});

test("footer uses the whole window and shows working and total counts only for the active project", t => {
  const { space, cx } = fixture(t);
  const quotaData = Object.fromEntries(["codex", "agy", "deepseek", "claude"]
    .map(id => [id, { at: Date.now(), value: { state: "unknown" } }]));
  host.agentList = [
    { tab: "t1", status: "working", space: space.id }, { tab: "t2", status: "idle", space: space.id },
    { tab: "t3", status: "blocked", space: "elsewhere" },
  ];
  const bar = new Status();
  bar.init({ quotaData }, cx);
  bar.width = 1360;
  let text = renderText(bar, cx);
  assert.ok(text.includes("2 агента") && text.includes("В работе") && text.includes("1"));
  space.branch = "feature/" + "a".repeat(90);
  selectLanguage("en");
  bar.width = 940;
  text = renderText(bar, cx);
  assert.ok(text.includes("1/2") && text.includes("Working") && text.includes("Limits"));
  for (const width of [250, 400, 600, 893, 1360, 2560]) {
    const { padding, gap, side } = statusLayout(width);
    const start = padding + side + gap;
    const available = width - 2 * start;
    assert.ok(available >= 108, "room for the limits popup");
    assert.equal(start + available / 2, width / 2);
  }
});

function copyContext() {
  const handles = [];
  const tasks = [];
  let notified = 0;
  const cx = {
    notify() { notified++; },
    notified: () => notified,
    focus_handle: () => ({}),
    timer: { every: () => ({ cancel() {}, is_done: () => false }), after: (_ms, action) => cx.spawn(action) },
    sleep: ms => new Promise(resolve => setTimeout(resolve, Math.min(ms, 5)).unref()),
    spawn(fn) {
      let done = false;
      const handle = { is_done: () => done, cancel() { done = true; } };
      handles.push(handle);
      tasks.push(Promise.resolve().then(() => fn(cx)).finally(() => { done = true; }));
      return handle;
    },
    killCopy() {
      for (const handle of handles) handle.cancel();
    },
    async drain() { while (tasks.length) await tasks.shift(); },
  };
  return cx;
}

test("Windows limits use fnm's default Node only when the executable is missing", async t => {
  const { cx } = fixture(t);
  resetQuotaCache();
  t.after(resetQuotaCache);
  host.appHomeDir = "C:/Herdr profile";
  host.execLocal = program => {
    if (program === "node") throw Error("cannot start node: program not found");
    return { code: 0, stdout: JSON.stringify({
      codex: { state: "ok", rows: [{ minutes: 10080, left: 44 }] },
      agy: { state: "ok", rows: [{ minutes: 300, left: 70 }] },
      deepseek: { state: "ok", balances: [{ currency: "USD", amount: "4.07" }] },
    }) };
  };
  const bar = new Status();
  bar.init({}, cx);
  bar.quotas.width = 1000;
  await cx.drain();
  const args = ["C:/Herdr profile/mods/herdr-ru-en/node-helper.cjs", "quota", "all", "codex", "agy", "deepseek", "claude"];
  assert.deepEqual(host.calls, [
    { program: "node", args }, { program: "fnm", args: ["exec", "--using=default", "node", ...args] },
  ]);
  const text = renderText(bar, cx);
  for (const label of ["44%", "70%", "4.07 USD"]) assert.ok(text.includes(label), label);

  host.calls.length = 0;
  host.execLocal = () => ({ code: 1, stdout: "" });
  bar.quotas.refresh(cx, { force: true });
  await cx.drain();
  assert.deepEqual(host.calls, [{ program: "node", args }]);
  assert.equal(bar.quotas.data.codex.value.state, "unknown");
  bar.close();
});

test("limits distinguish a missing Node runtime from a client timeout in both languages", async t => {
  const { cx } = fixture(t);
  resetQuotaCache();
  t.after(resetQuotaCache);
  host.appHomeDir = "/herdr";
  host.execLocal = () => { throw Object.assign(Error("missing"), { code: "ENOENT" }); };
  const detail = new Status();
  detail.init({ quotaDetails: true }, cx);
  await cx.drain();
  assert.deepEqual(host.calls.map(call => call.program), ["node", "fnm"]);
  assert.ok(renderText(detail, cx).includes("проверьте Node.js"));
  selectLanguage("en");
  assert.ok(renderText(detail, cx).includes("check Node.js"));
  host.execLocal = () => ({ code: 0, stdout: JSON.stringify({ agy: { state: "timeout" } }) });
  detail.quotas.refresh(cx, { force: true });
  await cx.drain();
  assert.ok(renderText(detail, cx).includes("request timed out"));
  selectLanguage("ru");
  assert.ok(renderText(detail, cx).includes("истекло время ожидания"));
  detail.close();
});

test("closing the limits popup during an in-flight read never strands the footer in infinite loading", async t => {
  const { overlays } = fixture(t);
  t.after(() => resetQuotaCache());
  resetQuotaCache();
  host.appHomeDir = "/herdr";

  let calls = 0;
  const payload = left => JSON.stringify({
    codex: { state: "ok", rows: [{ group: "", minutes: 10080, left, reset: 1798385016 }] },
    agy: { state: "ok", rows: [{ group: "Gemini Models", minutes: 300, left: 44, reset: 1797991083 }] },
    deepseek: { state: "ok", balances: [{ currency: "USD", amount: "4.07" }] },
    claude: { state: "signin" },
  });

  // First call comes from the transient popup and mimics Herdr stranding a closed
  // copy's HostModule exec promise forever (never resolves, never rejects).
  host.execLocal = () => {
    calls++;
    if (calls === 1) return new Promise(() => {});
    return Promise.resolve({ code: 0, stdout: payload(56), stderr: "" });
  };

  const popupCx = copyContext();
  const popup = new Status();
  popup.init({ quotaDetails: true }, popupCx);
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(popup.quotas.loading, true);

  // Footer starts while the popup's read is in flight, then the popup closes.
  const footerCx = copyContext();
  const footer = new Status();
  footer.init({}, footerCx);
  footer.quotas.width = 1000;
  await Promise.resolve();
  assert.equal(calls, 1, "footer joins the popup's in-flight read instead of duplicating it");
  assert.equal(footer.quotas.loading, true);

  popup.close();
  popupCx.killCopy();

  await footerCx.drain();
  assert.equal(calls, 2);
  assert.equal(footer.quotas.loading, false);
  const stripText = renderText(footer, footerCx);
  assert.ok(stripText.includes("Codex") && stripText.includes("56%") && stripText.includes("4.07 USD"));

  // Even if a copy's host task is cancelled without close(), is_done() unblocks recovery.
  resetQuotaCache();
  calls = 0;
  const rogueCx = copyContext();
  const rogue = new Status();
  rogue.init({ quotaDetails: true }, rogueCx);
  await Promise.resolve();
  assert.equal(calls, 1);
  const footer2Cx = copyContext();
  const footer2 = new Status();
  footer2.init({}, footer2Cx);
  footer2.quotas.width = 1000;
  await Promise.resolve();
  rogueCx.killCopy();
  await footer2Cx.drain();
  assert.equal(calls, 2);
  assert.equal(footer2.quotas.loading, false);
  assert.ok(renderText(footer2, footer2Cx).includes("56%"));

  // Opening the popup from the footer starts due reads on the footer itself, so
  // closing the popup mid-flight keeps the single footer read alive.
  resetQuotaCache();
  let resolveFooterRead;
  calls = 0;
  host.execLocal = () => {
    calls++;
    return new Promise(resolve => { resolveFooterRead = resolve; });
  };
  const expired = Object.fromEntries(["codex", "agy", "deepseek", "claude"]
    .map(id => [id, { at: Date.now() - 10 * 60 * 1000, value: { state: "unknown" } }]));
  const barCx = copyContext();
  const bar = new Status();
  bar.init({ quotaData: Object.fromEntries(["codex", "agy", "deepseek", "claude"].map(id => [id, { at: Date.now(), value: { state: "unknown" } }])) }, barCx);
  bar.quotas.width = 1000;
  bar.quotas.data = expired;
  renderButtons(bar, barCx).get("all-quotas")({}, barCx);
  await Promise.resolve();
  assert.equal(calls, 1);
  const openedCx = copyContext();
  const opened = new Status();
  opened.init(overlays.pop().props, openedCx);
  await Promise.resolve();
  assert.equal(calls, 1, "popup joins the footer's in-flight read instead of duplicating it");
  opened.close();
  openedCx.killCopy();
  resolveFooterRead({ code: 0, stdout: payload(73), stderr: "" });
  await barCx.drain();
  assert.equal(calls, 1);
  assert.equal(bar.quotas.loading, false);
  assert.ok(renderText(bar, barCx).includes("73%"));
  bar.close();
  footer.close();
  footer2.close();
});

test("cancelling a manual refresh in the popup still refreshes on the footer and recovers after synchronous errors", async t => {
  const { overlays } = fixture(t);
  t.after(() => resetQuotaCache());
  resetQuotaCache();
  host.appHomeDir = "/herdr";

  let calls = 0;
  const payload = left => JSON.stringify({
    codex: { state: "ok", rows: [{ group: "", minutes: 10080, left, reset: 1798385016 }] },
    agy: { state: "ok", rows: [{ group: "Gemini Models", minutes: 300, left: 40, reset: 1797991083 }] },
    deepseek: { state: "ok", balances: [{ currency: "USD", amount: "4.07" }] },
    claude: { state: "signin" },
  });

  host.execLocal = () => {
    calls++;
    if (calls === 1) return Promise.resolve({ code: 0, stdout: payload(50), stderr: "" });
    if (calls === 2) return new Promise(() => {});
    if (calls === 3) throw new Error("sync exec failure");
    return Promise.resolve({ code: 0, stdout: payload(31), stderr: "" });
  };

  const footerCx = copyContext();
  const footer = new Status();
  footer.init({}, footerCx);
  footer.quotas.width = 1000;
  await footerCx.drain();
  assert.ok(renderText(footer, footerCx).includes("50%"));

  // Open popup, click Refresh, and close popup while its exec is stranded.
  renderButtons(footer, footerCx).get("all-quotas")({}, footerCx);
  const popupCx = copyContext();
  const popup = new Status();
  popup.init(overlays.pop().props, popupCx);
  renderButtons(popup, popupCx).get("quota-refresh")({}, popupCx);
  await Promise.resolve();
  assert.equal(calls, 2);
  popup.close();
  popupCx.killCopy();

  // Footer's next tick picks up the cancelled forced refresh; even if exec throws
  // synchronously, it finishes cleanly without sticking in loading.
  footer.quotas.refresh(footerCx);
  await footerCx.drain();
  assert.equal(calls, 3);
  assert.equal(footer.quotas.loading, false);
  assert.equal(footer.quotas.data.codex.value.state, "unknown");

  // A subsequent forced refresh succeeds normally.
  footer.quotas.refresh(footerCx, { force: true });
  await footerCx.drain();
  assert.equal(calls, 4);
  assert.equal(footer.quotas.loading, false);
  assert.ok(renderText(footer, footerCx).includes("31%"));
  footer.close();
});

test("isPanelVisible reports false when the side panel is hidden or shows another tab", () => {
  const layout = json("layouts/herdr-ru-en.json");
  assert.equal(isPanelVisible("files", null), true);
  assert.equal(isPanelVisible("files", layout), false);
  const panel = findBlock(layout, "panel");
  panel.hidden = false;
  assert.equal(isPanelVisible("files", layout), true);
  assert.equal(isPanelVisible("changes", layout), false);
  findBlock(panel, "panel-body").active = "changes";
  assert.equal(isPanelVisible("files", layout), false);
  assert.equal(isPanelVisible("changes", layout), true);
});
