import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { host, renderButtons, taskContext } from "./host.mjs";

const { default: AgentOptionsPopup, agentEffortsForModel, buildAgentArgs, getAgentOptions } =
  await import("../mods/herdr-ru-en/agent-options.js");
const { default: Orchestration } = await import("../mods/herdr-ru-en/orchestration.js");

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
  const preset = ["codex", "--no-daemon", "-m", "gpt-6.3-astra", "-c", 'model_reasoning_effort="max"'];
  assert.deepEqual(buildAgentArgs("codex"), preset);
  click("effort-persistent");
  assert.deepEqual(buildAgentArgs("codex"), ["codex", "--no-daemon", "-m", "gpt-6.3-astra",
    "-c", 'model_reasoning_effort="persistent"']);
  click("model-gpt-6.2-sol");
  assert.equal(renderButtons(popup).has("opt-codex-effort-persistent"), false);
  assert.deepEqual(buildAgentArgs("codex"), ["codex", "--no-daemon", "-m", "gpt-6.2-sol"]);
  click("effort-ultra");
  click("model-gpt-6-luna");
  assert.equal(getAgentOptions("codex").effort, "default");
  assert.equal(renderButtons(popup).has("opt-codex-effort-ultra"), false);
  click("model-default");
  assert.deepEqual(buildAgentArgs("codex"), ["codex", "--no-daemon"]);
  renderButtons(popup, cx).get("opt-reset")({}, cx);
  assert.deepEqual(buildAgentArgs("codex"), preset);
});

test("Codex cache import updates popup and team choices without losing saved models on failed refresh", async t => {
  const { popup, cx, click } = codexPopup(t);
  const home = mkdtempSync(join(tmpdir(), "herdr-models-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  host.homeDir = home;
  mkdirSync(join(home, ".codex"));
  const cache = join(home, ".codex", "models_cache.json");
  const row = { slug: "gpt-7-test", visibility: "list", base_instructions: "private",
    supported_reasoning_levels: [{ effort: "high" }, { effort: "undefined-value" }, { effort: "persistent" }] };
  writeFileSync(cache, JSON.stringify({ models: [null, row, row, { ...row, slug: "gpt-7-test & cmd" },
    { ...row, slug: "gpt-7-hidden", visibility: "hide" }, { ...row, slug: "gpt-7-empty", supported_reasoning_levels: [] }] }));
  click("load");
  await cx.drain();
  assert.match(host.notifications.at(-1).body, / · 1$/);
  assert.deepEqual(host.prefs.get("herdr-customs.ru-en.codex-models"), [{ id: row.slug, efforts: ["high", "persistent"] }]);
  assert.deepEqual(agentEffortsForModel("codex", row.slug).map(option => option.id), ["default", "high", "persistent"]);
  click("model-gpt-7-test");
  click("effort-high");
  const form = new Orchestration();
  form.init({ folder: home }, cx);
  renderButtons(form, cx).get("orch-toggle-implement")({}, cx);
  assert.ok(renderButtons(form, cx).has("orch-implement-codex-model-gpt-7-test"));
  form.close();
  writeFileSync(cache, JSON.stringify({ models: [{ ...row, slug: "gpt-6.3-astra" }] }));
  click("load");
  await cx.drain();
  assert.deepEqual(agentEffortsForModel("codex", "gpt-6.3-astra").map(option => option.id), ["default", "high", "persistent"]);
  assert.equal(getAgentOptions("codex").model, row.slug);
  writeFileSync(cache, "{");
  click("load");
  await cx.drain();
  assert.deepEqual(buildAgentArgs("codex"), ["codex", "--no-daemon", "-m", row.slug, "-c", 'model_reasoning_effort="high"']);
  renderButtons(popup, cx).get("opt-reset")({}, cx);
  assert.deepEqual(buildAgentArgs("codex"), ["codex", "--no-daemon", "-m", "gpt-6.3-astra"]);
  assert.equal(renderButtons(popup, cx).has("opt-reset"), false);
  host.space = { id: "s1", active: true, machine: "remote", folder: "/project" };
  assert.equal(renderButtons(popup, cx).has("opt-codex-load"), false);
});

test("malformed cached settings cannot inject Codex arguments or duplicate buttons", t => {
  const { popup } = codexPopup(t);
  const model = "gpt-8-test --arg";
  host.prefs.set("herdr-customs.ru-en.codex-models", [null, { id: model, efforts: ["high"] },
    { id: "gpt-8-test", efforts: ["high", "--arg"] }, { id: "gpt-8-test", efforts: ["bogus"] }]);
  const buttons = renderButtons(popup);
  assert.ok(buttons.has("opt-codex-model-gpt-8-test"));
  assert.equal(buttons.has("opt-codex-model-" + model), false);
  assert.deepEqual(buildAgentArgs("codex", { model, effort: "--arg" }), ["codex", "--no-daemon", "-m", "gpt-6.3-astra",
    "-c", 'model_reasoning_effort="max"']);
});
