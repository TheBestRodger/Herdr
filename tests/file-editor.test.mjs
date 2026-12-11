import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { host, renderButtons, renderHandlers, renderText, taskContext } from "./host.mjs";

const { default: FileEditor } = await import("../mods/herdr-ru-en/file-editor.js");
const { default: Tabs } = await import("../mods/herdr-ru-en/tabs.js");
const { documentRevision, editorInfo, openEditor, requestClose } = await import("../mods/herdr-ru-en/editor-tabs.js");
const { selectLanguage, tr } = await import("../mods/herdr-ru-en/language.js");

async function fixture(t, raw = "one\r\ntwo\r\n", on = null) {
  const cwd = mkdtempSync(join(tmpdir(), "herdr-edit-"));
  const path = "src/index.js", file = join(cwd, path);
  mkdirSync(join(cwd, "src"));
  writeFileSync(file, raw);
  const old = { spaces: host.spaces, prefs: host.prefs, panes: host.panes, commands: host.commands, readOnMachine: host.readOnMachine };
  const tab = { id: "edit", active: true, named: true, name: path, panes: 1 };
  const project = { id: "project", active: true, folder: cwd, machine: on, tabs: [tab] };
  const place = { cwd, path, space: project.id, on, range: { start: 4, end: 7 } };
  const cx = taskContext();
  cx.stop_propagation = () => {};
  Object.assign(host, { spaces: [project], panes: [{ tab: tab.id, mod: "herdr-ru-en", pane: "source" }],
    prefs: new Map(), commands: [], readOnMachine: () => "remote\n" });
  const panels = [];
  t.after(() => {
    for (const panel of panels) if (!panel.closed) panel.close();
    Object.assign(host, old);
    rmSync(cwd, { force: true, recursive: true });
  });
  async function create(options = place) {
    const panel = new FileEditor();
    panels.push(panel);
    panel.init(options, cx);
    await cx.drain();
    return panel;
  }
  const editor = await create();
  const click = id => renderButtons(editor, cx).get("editor-" + id)({}, cx);
  const type = value => { editor.code.set_value(value); editor.code.emit("change", cx); };
  const press = key => {
    const binding = host.bindings.find(b => b.context.startsWith("HerdrSource") && b.keystroke === key);
    assert.ok(binding, key);
    renderHandlers(editor, cx, "on_action").get(binding.action)({}, cx);
  };
  return { file, editor, cx, place, project, tab, click, type, press, create };
}

test("editor jumps to preview selection, supports RU and EN search, wrap, save and undo", async t => {
  const { editor, cx, file, place, click, type, press } = await fixture(t);
  assert.deepEqual(editor.code.selected_range(), place.range);
  assert.ok(renderText(editor, cx).includes("Сохранено"));
  selectLanguage("en");
  assert.ok(renderText(editor, cx).includes("Saved"));
  click("wrap");
  assert.equal(editor.wrap, true);
  press("ctrl-а");
  assert.equal(editor.find.query.value(), "two");
  assert.deepEqual(editor.find.matches, [4]);
  type("два\n");
  assert.equal(editor.find, null);
  assert.equal(editorInfo("edit").dirty, true);
  type("one\ntwo\n");
  assert.equal(editorInfo("edit").dirty, false);
  assert.equal(renderButtons(editor, cx).has("editor-save"), false);
  type("два\n");
  press("ctrl-ы");
  type("three\n");
  press("ctrl-s");
  await cx.drain();
  assert.equal(readFileSync(file, "utf8"), "два\r\n");
  assert.equal(editor.code.value(), "three\n");
  assert.equal(editor.entry.dirty, true);
  assert.equal(documentRevision(place, place.path), 1);
  click("save");
  await cx.drain();
  assert.equal(editor.entry.dirty, false);
  assert.equal(readFileSync(file, "utf8"), "three\r\n");
  assert.ok(!JSON.stringify([...host.prefs]).includes("three"));
});

test("reopening selects the right tab, preserves drafts and disambiguates filenames", async t => {
  const { editor, cx, place, project, tab, type, create } = await fixture(t);
  const tabs = new Tabs();
  tabs.init();
  t.after(() => tabs.close());
  assert.ok(renderText(tabs, cx).includes("index.js"));
  type("keep my work");
  tab.active = false;
  const second = { ...tab, name: "test/index.js", id: "other", active: true };
  project.tabs.push(second);
  host.panes.push({ tab: second.id, pane: "tests", mod: "herdr-ru-en" });
  await create({ ...place, path: second.name });
  assert.ok(renderText(tabs, cx).includes("src/index.js"));
  assert.ok(renderText(tabs, cx).includes("test/index.js"));
  tab.name = "custom";
  tab.panes = 2;
  const range = { start: 5, end: 7 };
  openEditor(place, place.path, range);
  assert.deepEqual(host.commands, [
    { command: "tab.select", args: { id: tab.id } }, { command: "pane.focus", args: { pane: "source" } },
  ]);
  assert.ok(renderText(tabs, cx).includes("custom"));
  editor.render(cx);
  await cx.drain();
  assert.equal(editor.code.value(), "keep my work");
  assert.deepEqual(editor.code.selected_range(), range);
});

test("tab.new from a terminal can read before Herdr publishes the new tab and bind on the next snapshot", async t => {
  const { editor, cx, file, project, place, tab, create } = await fixture(t);
  editor.close();
  tab.name = "shell";
  host.panes = [{ tab: tab.id, pane: "shell", terminal: "term" }];
  openEditor(place, place.path, place.range);
  const first = await create(host.commands.at(-1).args.props);
  assert.equal(first.error, null);
  assert.equal(first.code.value(), "one\ntwo\n");
  assert.deepEqual(first.code.selected_range(), place.range);
  assert.equal(editorInfo(tab.id), undefined);
  first.code.set_value("edited while opening\n");
  first.code.emit("change", cx);
  const code = first.code;
  // The pane can lag the tab, and another tab may already have the keyboard.
  project.tabs.push({ id: "file", name: place.path, active: false });
  first.render(cx);
  await cx.drain();
  assert.equal(editorInfo("file"), undefined);
  host.panes.push({ tab: "file", mod: "herdr-ru-en", pane: "new" });
  first.render(cx);
  await cx.drain();
  assert.equal(editorInfo("file"), first.entry);
  assert.equal(first.entry.pane, "new");
  assert.equal(first.code, code);
  assert.ok(first.entry.dirty);
  first.save(cx);
  await cx.drain();
  assert.equal(readFileSync(file, "utf8"), "edited while opening\r\n");
});

test("opening a second file while the previous editor is still active never replaces its registration", async t => {
  const { editor, project, place, tab, type, cx, create, file } = await fixture(t);
  type("pending");
  const path = "another.js";
  writeFileSync(join(place.cwd, path), "second");
  openEditor(place, path);
  const next = await create(host.commands.at(-1).args.props);
  assert.equal(next.code.value(), "second");
  assert.equal(next.entry.tab, undefined);
  assert.equal(editorInfo(tab.id), editor.entry);
  tab.active = false;
  project.tabs.push({ id: "second", name: path, active: true });
  host.panes.push({ tab: "second", mod: "herdr-ru-en", pane: "another" });
  next.render(cx);
  await cx.drain();
  assert.equal(editorInfo("second"), next.entry);
  editor.save(cx);
  await cx.drain();
  assert.equal(readFileSync(file, "utf8"), "pending");
  openEditor(place, place.path);
  assert.deepEqual(host.commands.at(-1), { command: "tab.select", args: { id: tab.id } });
});

test("a restored editor waits for its own project and does not read or overwrite a different folder", async t => {
  const { editor, project, place, file, cx, create } = await fixture(t);
  editor.close();
  host.spaces = [];
  const restored = await create();
  assert.equal(restored.code, undefined);
  host.spaces = [{ ...project, folder: join(place.cwd, "src") }];
  restored.render(cx);
  await cx.drain();
  assert.equal(restored.code, undefined);
  project.active = false;
  host.spaces = [project, { id: "other", active: true, tabs: [] }];
  restored.render(cx);
  await cx.drain();
  assert.equal(restored.code.value(), "one\ntwo\n");
  restored.code.set_value("unsaved");
  restored.code.emit("change", cx);
  project.folder = join(place.cwd, "src");
  restored.save(cx);
  await cx.drain();
  assert.ok(restored.error);
  assert.equal(restored.code.value(), "unsaved");
  assert.equal(readFileSync(file, "utf8"), "one\r\ntwo\r\n");
});

test("tab close supports cancellation, save-and-close and changes made during a save", async t => {
  const { editor, cx, click, type, press, file } = await fixture(t);
  const tabs = new Tabs();
  tabs.init();
  t.after(() => tabs.close());
  type("first");
  renderButtons(tabs, cx).get("close-edit")({}, cx);
  assert.ok(renderText(editor, cx).includes(tr("Save before closing?")));
  click("cancel");
  assert.equal(editor.entry.close, null);
  press("ctrl-w");
  click("confirm-save");
  type("later");
  await cx.drain();
  assert.equal(host.commands.some(x => x.command === "tab.close"), false);
  assert.equal(readFileSync(file, "utf8"), "first");
  click("confirm-save");
  await cx.drain();
  assert.deepEqual(host.commands.at(-1), { command: "tab.close", args: { id: "edit" } });
  assert.equal(readFileSync(file, "utf8"), "later");
  assert.equal(editor.entry.dirty, false);
});

test("external changes never disappear, failed reload preserves the buffer and discard is explicit", async t => {
  const { editor, cx, click, type, file } = await fixture(t);
  type("mine");
  writeFileSync(file, "theirs");
  click("save");
  await cx.drain();
  assert.equal(editor.conflict, true);
  assert.equal(editor.code.value(), "mine");
  assert.equal(readFileSync(file, "utf8"), "theirs");
  let copy;
  cx.write_to_clipboard = value => { copy = value; };
  click("copy");
  assert.equal(copy, "mine");
  click("read-disk");
  click("reload");
  await cx.drain();
  assert.equal(editor.code.value(), "mine");
  click("cancel");
  click("reload");
  unlinkSync(file);
  click("discard");
  await cx.drain();
  assert.equal(editor.code.value(), "mine");
  assert.ok(editor.error);
  writeFileSync(file, "theirs");
  click("reload");
  click("discard");
  type("newer");
  await cx.drain();
  assert.equal(editor.code.value(), "newer");
  click("reload");
  click("discard");
  await cx.drain();
  assert.equal(editor.code.value(), "theirs");
  assert.equal(editor.entry.dirty, false);
});

test("native close restores an in-memory draft, pane discard forgets it and unrelated closes pass through", async t => {
  const { editor, cx, type, create, file } = await fixture(t);
  type("private draft");
  editor.close();
  assert.equal(editorInfo("edit"), undefined);
  assert.ok(!JSON.stringify([...host.prefs]).includes("private draft"));
  writeFileSync(file, "concurrent edit");
  const restored = await create();
  assert.equal(restored.code.value(), "private draft");
  assert.equal(restored.entry.dirty, true);
  restored.save(cx);
  await cx.drain();
  assert.equal(restored.conflict, true);
  requestClose("pane.close", { pane: "shell" });
  assert.deepEqual(host.commands.at(-1), { command: "pane.close", args: { pane: "shell" } });
  requestClose("pane.close", { pane: "source" });
  renderButtons(restored, cx).get("editor-discard")({}, cx);
  assert.deepEqual(host.commands.at(-1), { command: "pane.close", args: { pane: "source" } });
  restored.close();
  assert.equal((await create()).code.value(), "concurrent edit");
});

test("remote editor is read-only and a binary file can be retried after replacement", async t => {
  const { editor, cx, file, place, create } = await fixture(t, "binary\0");
  assert.equal(editor.code, undefined);
  writeFileSync(file, "text");
  renderButtons(editor, cx).get("editor-retry")({}, cx);
  await cx.drain();
  assert.equal(editor.code.value(), "text");
  editor.close();
  host.spaces[0].machine = "machine";
  const remote = await create({ ...place, on: "machine" });
  assert.equal(remote.code.value(), "remote\n");
  assert.ok(renderText(remote, cx).includes(tr("Remote files are read-only")));
  assert.ok(!renderButtons(remote, cx).has("editor-save"));
  remote.save(cx);
  await cx.drain();
  assert.equal(readFileSync(file, "utf8"), "text");
});

test("restored tabs cannot read or save a different project's file on this computer", async t => {
  const { editor, cx, project, place, type, create, file } = await fixture(t);
  type("pending");
  project.machine = "builder";
  editor.save(cx);
  await cx.drain();
  assert.equal(editor.error, tr("Reopen the file from its project folder."));
  assert.equal(readFileSync(file, "utf8"), "one\r\ntwo\r\n");
  editor.close();
  const other = await create();
  assert.equal(other.code, undefined);
  assert.ok(other.error);
  other.close();
  project.machine = null;
  project.id = "builder/" + project.id;
  const mismatch = await create(place);
  assert.equal(mismatch.code, undefined);
  assert.ok(mismatch.error);
});

test("closing the application or project checks all editors again after every decision", async t => {
  const { editor, project, tab, place, create, type, cx, click } = await fixture(t);
  tab.active = false;
  project.tabs.push({ ...tab, name: "test.js", id: "two", active: true });
  host.panes.push({ tab: "two", pane: "second", mod: "herdr-ru-en" });
  writeFileSync(join(place.cwd, "test.js"), "old");
  const second = await create({ ...place, path: "test.js" });
  type("edit one");
  second.code.set_value("edit two");
  second.code.emit("change", cx);
  requestClose("window.close");
  assert.ok(renderText(editor, cx).includes(tr("Save before closing the window?")));
  click("discard");
  assert.ok(!host.commands.some(c => c.command === "window.close"));
  renderButtons(second, cx).get("editor-cancel")({}, cx);
  assert.equal(editor.entry.discarded, false);
  requestClose("space.close", { id: project.id });
  assert.ok(renderText(editor, cx).includes(tr("Save before closing the project?")));
  click("discard");
  type("revised");
  renderButtons(second, cx).get("editor-confirm-save")({}, cx);
  await cx.drain();
  assert.equal(readFileSync(join(place.cwd, "test.js"), "utf8"), "edit two");
  assert.ok(!host.commands.some(c => c.command === "space.close"));
  click("discard");
  assert.deepEqual(host.commands.at(-1), { command: "space.close", args: { id: project.id } });
});
