import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("Files shares a visible horizontal resize boundary with the active tab", () => {
  const layout = JSON.parse(readFileSync(new URL("../layouts/herdr-ru-en.json", import.meta.url), "utf8"));
  const work = layout.children.find(node => node.id === "work");
  const body = work.children.find(node => node.id === "work-body");
  assert.equal(body.type, "row");
  assert.equal(body.resizable, true);
  assert.ok(body.divider.width > 0);
  assert.equal(body.divider.color, "border");
  assert.equal(body.divider.hover, "accent");
  assert.equal(body.divider.active, "accent");

  const [main, panel] = body.children;
  assert.equal(main.content.tab, "active");
  assert.ok(main.min >= 240, "keep the active tab usable when expanding Files");
  assert.ok(panel.min < panel.size.px && panel.size.px < panel.max);
  const stack = panel.children.find(node => node.id === "panel-body");
  assert.equal(stack.type, "stack");
  assert.equal(stack.children.find(node => node.id === "files").content.props.part, "files");
});
