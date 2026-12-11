import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { host, renderButtons, renderHandlers, renderText, taskContext } from "./host.mjs";

const { default: Files } = await import("../mods/herdr-ru-en/files.js");
const { markDocumentSaved } = await import("../mods/herdr-ru-en/editor-tabs.js");
const { tr } = await import("../mods/herdr-ru-en/language.js");
const { sourceOptions } = await import("../mods/herdr-ru-en/source-view.js");

async function browser(t, cwd, on = null) {
  const previous = { spaces: host.spaces, commands: host.commands, prefs: host.prefs };
  const space = { id: "files", folder: cwd, machine: on, active: true, tabs: [] };
  Object.assign(host, { spaces: [space], commands: [], prefs: new Map() });
  const cx = taskContext(), panel = new Files();
  t.after(() => { panel.close(); Object.assign(host, previous); });
  panel.init({}, cx);
  await cx.drain();
  const buttons = () => renderButtons(panel, cx);
  return { panel, cx, buttons, location: { cwd, on, space: space.id } };
}

function expectTab(location, path, range) {
  assert.deepEqual(host.commands.splice(0), [{ command: "tab.new", args: {
    space: location.space, name: path, mod: "herdr-ru-en", props: { part: "fileEditor", ...location, path, range },
  } }]);
}

test("file rows keep preview and editor actions separate and guard against stale project clicks", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "herdr-files-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const path = "src/цвета.tsx", text = "\uFEFF😀 старт\r\nцвета\r\nend";
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, path), text);
  const { panel, cx, buttons, location } = await browser(t, cwd);
  assert.ok(!buttons().has("open-file-src"));
  buttons().get("file-src")({}, cx);
  await cx.drain();
  const action = "open-file-" + path;
  for (const prop of ["tooltip", "accessibility_label"]) {
    assert.equal(renderHandlers(panel, cx, prop).get(action), tr("Open in editor"));
  }
  const open = buttons().get(action);
  let stopped = false;
  const click = { stop_propagation() { stopped = true; } };
  open({}, click);
  assert.ok(stopped);
  assert.equal(panel.file, null);
  expectTab(location, path, null);

  buttons().get("file-" + path)({}, cx);
  await cx.drain();
  assert.equal(panel.code.value(), text);
  assert.equal(host.commands.length, 0);
  const labels = renderText(panel, cx);
  assert.ok(labels.includes(tr("Edit")) && labels.includes("цвета.tsx"));
  assert.equal(renderHandlers(panel, cx, "tooltip").get("files-path"), path);
  const edit = buttons().get("files-edit");
  edit({}, cx);
  expectTab(location, path, null);
  panel.code.set_selected_range({ start: text.indexOf("цвета"), end: text.indexOf("end") });
  edit({}, cx);
  expectTab(location, path, { start: "😀 старт\n".length, end: "😀 старт\nцвета\n".length });
  panel.code.set_selected_range({ start: text.length, end: text.length });
  edit({}, cx);
  const eof = "😀 старт\nцвета\nend".length;
  expectTab(location, path, { start: eof, end: eof });

  host.spaces = [{ ...host.spaces[0], id: "other" }];
  open({}, click);
  edit({}, cx);
  assert.deepEqual(host.commands, []);
});

test("saving the previewed document refreshes just that preview and ignores the truncation marker", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "herdr-save-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const path = "file.txt";
  writeFileSync(join(cwd, path), "x".repeat(400010));
  const { panel, cx, buttons, location } = await browser(t, cwd);
  buttons().get("file-" + path)({}, cx);
  await cx.drain();
  const code = panel.code;
  code.set_selected_range({ start: 5, end: code.value().length });
  buttons().get("files-edit")({}, cx);
  expectTab(location, path, { start: 5, end: 400000 });
  writeFileSync(join(cwd, path), "saved");
  markDocumentSaved(location, "other.txt");
  panel.render(cx);
  await cx.drain();
  assert.equal(panel.code, code);
  markDocumentSaved(location, path);
  panel.render(cx);
  await cx.drain();
  assert.equal(panel.code.value(), "saved");
  panel.show("missing.txt", cx);
  await cx.drain();
  assert.ok(!buttons().has("files-edit"));
});

test("remote previews offer Open and never pass search excerpt offsets to a tab", async t => {
  const previous = { execOnMachine: host.execOnMachine, readOnMachine: host.readOnMachine };
  t.after(() => Object.assign(host, previous));
  host.execOnMachine = async (_on, program) => program === "sh"
    ? { code: 0, stdout: "fremote.js\0.\0" } : { code: 1 };
  host.readOnMachine = async () => "one\ntwo";
  const { panel, cx, buttons, location } = await browser(t, "/srv/code", "builder");
  buttons().get("file-remote.js")({}, cx);
  await cx.drain();
  const labels = renderText(panel, cx);
  assert.ok(labels.includes(tr("Open")) && !labels.includes(tr("Edit")));
  const edit = buttons().get("files-edit");
  edit({}, cx);
  expectTab(location, "remote.js", null);
  assert.ok(panel.selectHit({ line: 2, column: 0, length: 3, matched: "two" }, "two"));
  assert.ok(!buttons().has("files-edit"));
  edit({}, cx);
  assert.deepEqual(host.commands, []);
});

test("preview and editor share syntax colors and language aliases", () => {
  const opts = sourceOptions("src/Example.TSX", { ansi5: "violet", dim: "gray" });
  assert.equal(opts.language, "js");
  assert.equal(opts.syntax.keyword, "violet");
  assert.equal(opts.syntax.comment, "gray");
  assert.equal(sourceOptions(".config/README", {}).language, "txt");
});
