import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { host, renderButtons, renderText, taskContext } from "./host.mjs";

const { default: AgentOptionsPopup, agentEffortsForModel, buildAgentArgs, getAgentOptions } =
  await import("../mods/herdr-ru-en/agent-options.js");
const { default: Orchestration } = await import("../mods/herdr-ru-en/orchestration.js");
const { selectLanguage } = await import("../mods/herdr-ru-en/language.js");
const statusLine = "tui.status_line=['model-with-reasoning','context-remaining','context-window-size','current-dir','thread-name']";
const windowArgs = ["-c", "model_context_window=872000", "-c", statusLine];

function codexPopup(t) {
  const prev = { space: host.space, spaces: host.spaces, prefs: host.prefs,
    notifications: host.notifications, homeDir: host.homeDir };
  Object.assign(host, { space: null, spaces: null, prefs: new Map(), notifications: [] });
  const popup = new AgentOptionsPopup(), cx = taskContext();
  popup.init({ agent: "codex" }, cx);
  t.after(() => { popup.close(); Object.assign(host, prev); });
  const click = id => renderButtons(popup, cx).get("opt-codex-" + id)({}, cx);
  return { popup, cx, click };
}

test("Codex defaults to Astra Max, keeps CLI defaults selectable and drops unsupported efforts", t => {
  const { click, popup, cx } = codexPopup(t);
  const preset = ["codex", "--no-daemon", "-m", "gpt-6.3-astra", "-c", 'model_reasoning_effort="max"', ...windowArgs];
  assert.deepEqual(buildAgentArgs("codex"), preset);
  click("effort-persistent");
  assert.deepEqual(buildAgentArgs("codex"), ["codex", "--no-daemon", "-m", "gpt-6.3-astra",
    "-c", 'model_reasoning_effort="persistent"', ...windowArgs]);
  click("model-gpt-6.2-sol");
  assert.equal(renderButtons(popup).has("opt-codex-effort-persistent"), false);
  assert.deepEqual(buildAgentArgs("codex"), ["codex", "--no-daemon", "-m", "gpt-6.2-sol", ...windowArgs]);
  click("effort-ultra");
  click("model-gpt-6-luna");
  assert.equal(getAgentOptions("codex").effort, "default");
  assert.equal(renderButtons(popup).has("opt-codex-effort-ultra"), false);
  click("model-default");
  assert.deepEqual(buildAgentArgs("codex"), ["codex", "--no-daemon", ...windowArgs]);
  renderButtons(popup, cx).get("opt-reset")({}, cx);
  assert.deepEqual(buildAgentArgs("codex"), preset);
});

test("Codex window is translated, kept with SSH permissions and scoped to Codex", t => {
  const { popup, cx } = codexPopup(t);
  assert.ok(renderText(popup, cx).includes("Максимальное окно контекста"));
  assert.ok(renderText(popup, cx).includes("872 000"));
  selectLanguage("en");
  assert.ok(renderText(popup, cx).includes("Max context window"));
  const args = buildAgentArgs("codex", { permission: "workspace" }, { ssh: true, run: ["wrapper", "codex"] });
  assert.deepEqual(args.slice(0, 3), ["wrapper", "codex", "--no-daemon"]);
  assert.deepEqual(args.slice(7, 11), windowArgs);
  assert.ok(args.includes("permissions.herdr-ssh.network.enabled=true"));
  for (const id of ["agy", "deepseek", "claude"]) {
    assert.ok(!buildAgentArgs(id).some(value => /model_context_window|tui.status_line/.test(value)));
  }
});

test("Codex cache import updates popup and team choices without losing saved models on failed refresh", async t => {
  const { popup, cx, click } = codexPopup(t);
  const home = mkdtempSync(join(tmpdir(), "herdr-models-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  host.homeDir = home;
  mkdirSync(join(home, ".codex"));
  const cache = join(home, ".codex", "models_cache.json");
  const row = { slug: "gpt-7-test", visibility: "list", base_instructions: "private", context_window: 128000, max_context_window: 512000,
    supported_reasoning_levels: [{ effort: "high" }, { effort: "undefined-value" }, { effort: "persistent" }] };
  writeFileSync(cache, JSON.stringify({ models: [null, row, row, { ...row, slug: "gpt-7-test & cmd" },
    { ...row, slug: "gpt-7-hidden", visibility: "hide" }, { ...row, slug: "gpt-7-empty", supported_reasoning_levels: [] }] }));
  click("load");
  await cx.drain();
  assert.match(host.notifications.at(-1).body, / · 1$/);
  assert.deepEqual(host.prefs.get("herdr-customs.ru-en.codex-models"), [
    { id: row.slug, efforts: ["high", "persistent"], maxContextWindow: 512000 },
  ]);
  assert.deepEqual(agentEffortsForModel("codex", row.slug).map(option => option.id), ["default", "high", "persistent"]);
  click("model-gpt-7-test");
  click("effort-high");
  assert.ok(renderText(popup, cx).includes("512 000"));
  const form = new Orchestration();
  form.init({ folder: home }, cx);
  renderButtons(form, cx).get("orch-toggle-implement")({}, cx);
  assert.ok(renderButtons(form, cx).has("orch-implement-codex-model-gpt-7-test"));
  assert.ok(renderText(form, cx).includes("512 000"));
  form.close();
  writeFileSync(cache, JSON.stringify({ models: [{ ...row, slug: "gpt-6.3-astra", max_context_window: "1 --bad" }] }));
  click("load");
  await cx.drain();
  assert.deepEqual(agentEffortsForModel("codex", "gpt-6.3-astra").map(option => option.id), ["default", "high", "persistent"]);
  assert.equal(getAgentOptions("codex").model, row.slug);
  writeFileSync(cache, "{");
  click("load");
  await cx.drain();
  assert.deepEqual(buildAgentArgs("codex"), ["codex", "--no-daemon", "-m", row.slug, "-c", 'model_reasoning_effort="high"',
    "-c", "model_context_window=512000", "-c", statusLine]);
  renderButtons(popup, cx).get("opt-reset")({}, cx);
  assert.deepEqual(buildAgentArgs("codex"), ["codex", "--no-daemon", "-m", "gpt-6.3-astra", ...windowArgs]);
  assert.equal(renderButtons(popup, cx).has("opt-reset"), false);
  host.space = { id: "s1", active: true, machine: "remote", folder: "/project" };
  assert.equal(renderButtons(popup, cx).has("opt-codex-load"), false);
});

test("malformed cached settings cannot inject Codex arguments or duplicate buttons", t => {
  const { popup } = codexPopup(t);
  const model = "gpt-8-test --arg";
  host.prefs.set("herdr-customs.ru-en.codex-models", [null, { id: model, efforts: ["high"] },
    { id: "gpt-8-test", efforts: ["high", "--arg"], maxContextWindow: "1 --arg" }, { id: "gpt-8-test", efforts: ["bogus"] }]);
  const buttons = renderButtons(popup);
  assert.ok(buttons.has("opt-codex-model-gpt-8-test"));
  assert.equal(buttons.has("opt-codex-model-" + model), false);
  assert.ok(buildAgentArgs("codex", { model: "gpt-8-test" }).includes("model_context_window=872000"));
  assert.deepEqual(buildAgentArgs("codex", { model, effort: "--arg" }), ["codex", "--no-daemon", "-m", "gpt-6.3-astra",
    "-c", 'model_reasoning_effort="max"', ...windowArgs]);
});
