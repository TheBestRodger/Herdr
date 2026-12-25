import assert from "node:assert/strict";
import test from "node:test";
import { renderButtons, renderHandlers, renderText, taskContext } from "./host.mjs";

const { runView } = await import("../mods/herdr-ru-en/pipeline-run.js");
const { language, selectLanguage, tr } = await import("../mods/herdr-ru-en/language.js");

function dashboard(overrides = {}, size) {
  const cx = taskContext(), eventCx = taskContext(), calls = [];
  const engine = {
    config: { project: { folder: "D:/проекты/Herdr" }, task: "One\nTwo", mode: "implement-first", reviewStrategy: "consensus" },
    startedAt: 1_000, now: () => 3_662_000, phase: "review", decisions: [], paused: false, compact: false,
    roles: [
      { stage: "lead", role: "Implementer", id: "codex", status: "done", inputChars: 600, tokens: 351, elapsedMs: 65_000,
        address: "t1", options: { model: "gpt-6.3-astra" } },
      { stage: "review-1", role: "Reviewer", round: 1, focus: "security", id: "agy", status: "working", clientStatus: "working",
        address: "t2", inputChars: 400, elapsedMs: 17_000, progress: 57, options: { model: "gemini-4-neon" } },
      { stage: "review-2", role: "Reviewer", round: 2, id: "codex", status: "error", message: "Terminal lost",
        inputChars: 0, elapsedMs: 0, options: {} },
      { stage: "test", role: "Tester", id: "claude", status: "queued", inputChars: 0, elapsedMs: 0, options: {} },
    ],
    action(name, key, context) {
      assert.equal(context, eventCx);
      calls.push([name, key]);
    },
    ...overrides,
  };
  const view = { render: context => runView(engine, context, size) };
  const buttons = () => renderButtons(view, cx);
  const click = id => buttons().get("run-" + id)({}, eventCx);
  return { engine, calls, view, cx, buttons, click };
}

test("the scroll area and run buttons stop window dragging without breaking button actions", () => {
  const { engine, view, cx, calls, buttons, click } = dashboard();
  const pressed = renderHandlers(view, cx, "on_mouse_down");
  assert.deepEqual(new Set(pressed.keys()), new Set([...buttons().keys(), "run-content"]));
  let stopped = 0;
  for (const down of pressed.values()) down({}, { stop_propagation() { stopped++; } });
  assert.equal(stopped, buttons().size + 1);
  assert.ok(!buttons().has("run-show-review-2"));
  assert.ok(!buttons().has("run-retry-review-1"));
  click("show-review-1");
  click("retry-review-2");
  click("pause");
  engine.paused = true;
  assert.ok(!buttons().has("run-pause"));
  click("resume");
  click("cancel");
  assert.deepEqual(calls, [["show", "review-1"], ["retry", "review-2"], ["pause", undefined],
    ["resume", undefined], ["cancel", undefined]]);
});

test("resizing preserves controls, the current page and disputed choices across narrow and wide layouts", () => {
  const decisions = Array.from({ length: 5 }, (_, i) => ({
    id: "F" + (i + 1), title: "Issue " + (i + 1), reason: "Pager", choice: "skip",
  }));
  const size = { width: 850, height: 640 };
  const { view, cx, click, buttons, calls } = dashboard({ phase: "decide", decisions }, size);
  click("page-4");
  const wide = [...buttons().keys()];
  assert.ok(wide.includes("run-accept-F5") && wide.includes("run-continue"));
  assert.ok(renderText(view, cx).includes(tr("Consensus")));
  Object.assign(size, { width: 420, height: 350 });
  assert.deepEqual([...buttons().keys()], wide);
  const narrow = renderText(view, cx);
  assert.ok(!narrow.includes(tr("Consensus")) && narrow.includes("5/5"));
  assert.ok(narrow.includes("AGY · Gemini 4 Neon") && narrow.includes("✓ " + tr("Skip")));
  click("accept-F5");
  assert.deepEqual(calls, [["accept", "F5"]]);
});

test("compact mode leaves one expand button and finished runs keep terminal links and close", () => {
  const { engine, buttons, click, calls } = dashboard({ compact: true });
  assert.deepEqual([...buttons().keys()], ["run-toggle"]);
  click("toggle");
  engine.compact = false;
  for (const phase of ["complete", "cancelled"]) {
    Object.assign(engine, { phase, endedAt: 92_000 });
    assert.deepEqual([...buttons().keys()].sort(), ["run-close", "run-show-lead", "run-show-review-1", "run-toggle"]);
    click("close");
  }
  assert.deepEqual(calls, [["toggle", undefined], ["close", undefined], ["close", undefined]]);
});

test("the tracker never marks a bypassed discussion or fix as completed after a clean review", () => {
  const { engine, view, cx } = dashboard({ phase: "test", visited: new Set(["implement", "review", "test"]) });
  const text = renderText(view, cx);
  assert.ok(text.includes("✓ " + tr("Review")));
  assert.ok(text.includes("— " + tr("Discussion")) && text.includes("— " + tr("Fixes")));
  engine.visited.add("assess");
  assert.ok(renderText(view, cx).includes("✓ " + tr("Cross-check")));
});

test("the dashboard distinguishes estimated input from measured tokens and freezes elapsed time", t => {
  const { engine, view, cx } = dashboard();
  const previous = language();
  t.after(() => selectLanguage(previous));
  selectLanguage("ru");
  const ru = renderText(view, cx);
  assert.ok(ru.includes("1:01:01") && ru.includes("01:05"));
  assert.ok(ru.includes("В работе · 57%"));
  assert.ok(ru.includes("Токены 351") && ru.includes("Оценка входных токенов ≈ 334"));
  assert.ok(ru.includes("AGY · Gemini 4 Neon"));
  assert.ok(ru.includes("D:/проекты/Herdr") && ru.includes("Terminal lost"));

  selectLanguage("en");
  engine.roles[1].tokens = 450;
  Object.assign(engine.roles[3], { id: "deepseek", native: true, options: { model: "deepseek-v4-pro[1m]" } });
  Object.assign(engine, { phase: "cancelled", endedAt: 92_000 });
  const en = renderText(view, cx);
  assert.ok(en.includes("01:31") && en.includes("Cancelled"));
  assert.ok(en.includes("Tokens 801") && !en.some(label => label.includes("≈")));
  assert.ok(en.includes("Server launcher controls model and permissions"));
  assert.ok(!en.some(label => label.includes("V4 Pro")));
  assert.ok(en.includes("D:/проекты/Herdr") && en.includes("Terminal lost"));
});

test("disputed findings use bounded pages and continue requires a choice on every page", () => {
  const decisions = Array.from({ length: 5 }, (_, i) => ({
    id: "F" + (i + 1), title: "Focus lost", location: "src/окно.js:17", reason: "Switching tabs",
    votes: [{ round: 1, verdict: "fix", reason: "Reproduced" }, { round: 2, verdict: "out", reason: "Pre-existing" }],
  }));
  const { buttons, click, calls, engine, view, cx } = dashboard({ phase: "decide", decisions });
  engine.config.project = { target: "alice@dev", folder: "/srv/Herdr" };
  engine.config.scope = "Only keyboard navigation";
  const text = renderText(view, cx);
  assert.ok(text.includes("alice@dev · /srv/Herdr") && text.includes(engine.config.scope));
  assert.ok(text.includes("src/окно.js:17") && text.includes("Switching tabs"));
  assert.ok(text.includes("Reproduced") && text.includes("Pre-existing"));
  assert.ok(text.some(label => label.includes("1 · AGY · Gemini 4 Neon")));
  assert.ok(!buttons().has("run-accept-F5"));
  assert.ok(!buttons().has("run-retry-review-2"));
  click("accept-F1");
  decisions[0].choice = "accept";
  click("page-4");
  assert.ok(!buttons().has("run-accept-F1"));
  click("skip-F5");
  decisions[4].choice = "skip";
  assert.ok(!buttons().has("run-continue"));
  click("page-0");
  decisions.slice(1, 4).forEach(item => { item.choice = "accept"; });
  engine.paused = true;
  assert.ok(!buttons().has("run-continue"));
  engine.paused = false;
  click("continue");
  assert.deepEqual(calls, [["accept", "F1"], ["skip", "F5"], ["continue", undefined]]);
});

test("a failed check requests a decision before retrying or continuing", () => {
  const decisions = [{ id: "T1", title: "Tests failed", reason: "1 failure" }];
  const { engine, buttons, click, calls } = dashboard({ phase: "decide", decisions });
  engine.roles[3].status = "error";
  assert.ok(!buttons().has("run-retry-test"));
  assert.ok(!buttons().has("run-continue"));
  click("accept-T1");
  decisions[0].choice = "accept";
  click("skip-T1");
  decisions[0].choice = "skip";
  click("continue");
  assert.deepEqual(calls, [["accept", "T1"], ["skip", "T1"], ["continue", undefined]]);
});
