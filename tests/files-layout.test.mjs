import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("Files shares a visible horizontal resize boundary with the active tab", () => {
  const layout = JSON.parse(readFileSync(new URL("../layouts/herdr-ru-en.json", import.meta.url), "utf8"));
  const work = layout.children.find(node => node.id === "workspace").children.find(node => node.id === "work");
  const body = work.children.find(node => node.id === "work-body");
  assert.equal(body.type, "row");
  assert.equal(body.resizable, true);
  assert.ok(body.divider.width > 0);
  assert.equal(body.divider.color, "border");
  assert.equal(body.divider.hover, "accent");
  assert.equal(body.divider.active, "accent");

  const [stage, panel] = body.children;
  assert.equal(stage.type, "stack");
  const main = stage.children.find(node => node.id === stage.active);
  assert.equal(main.id, "main");
  assert.equal(stage.children.find(node => node.id === "welcome").content.props.part, "welcome");
  assert.equal(main.content.tab, "active");
  assert.ok(stage.min >= 240, "keep the active tab usable when expanding Files");
  assert.ok(panel.min >= 280 && panel.min < panel.max);
  assert.ok(panel.size.weight > 0 && stage.size.weight > panel.size.weight,
    "both panes share the available width instead of clipping the right edge");
  const stack = panel.children.find(node => node.id === "panel-body");
  assert.equal(stack.type, "stack");
  assert.equal(stack.children.find(node => node.id === "files").content.props.part, "files");
});

test("the status strip spans the window below both the sidebar footer and the work area", () => {
  const layout = JSON.parse(readFileSync(new URL("../layouts/herdr-ru-en.json", import.meta.url), "utf8"));
  assert.equal(layout.type, "column");
  assert.equal(layout.resizable, false);
  const [workspace, status] = layout.children;
  assert.equal(workspace.type, "row");
  assert.equal(workspace.resizable, true);
  assert.deepEqual(workspace.children.map(node => node.id), ["sidebar", "work"]);
  const footer = workspace.children[0].children.at(-1);
  assert.equal(footer.id, "sidebar-footer");
  assert.equal(footer.content.props.footer, true);
  assert.equal(status.id, "status");
  assert.equal(status.content.props.part, "status");
  assert.equal(status.size.px, 30);
  assert.ok(!workspace.children[1].children.some(node => node.id === "status"));
});
