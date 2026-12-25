import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { exec, host, renderButtons, renderText, taskContext } from "./host.mjs";

const require = createRequire(import.meta.url);
const { parseDeepSeekModels } = require("../mods/herdr-ru-en/node-helper.cjs");
const { default: AgentOptionsPopup, agentEffortsForModel, buildAgentArgs, describeAgentOptions, getAgentOptions } =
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

function deepSeekPopup(t) {
  const prev = { space: host.space, spaces: host.spaces, prefs: host.prefs,
    notifications: host.notifications, appHomeDir: host.appHomeDir };
  Object.assign(host, { space: null, spaces: null, prefs: new Map(), notifications: [] });
  selectLanguage("ru");
  const popup = new AgentOptionsPopup(), cx = taskContext();
  popup.init({ agent: "deepseek" }, cx);
  t.after(() => { popup.close(); Object.assign(host, prev); selectLanguage("ru"); });
  const click = id => renderButtons(popup, cx).get("opt-deepseek-" + id)({}, cx);
  return { popup, cx, click };
}

test("DeepSeek defaults to V4.1 Flash 1M, supports V4 Pro and falls back from retired models", t => {
  const { click, popup, cx } = deepSeekPopup(t);
  assert.deepEqual(buildAgentArgs("deepseek"), ["--model", "deepseek-flash[1m]"]);
  assert.equal(describeAgentOptions("deepseek", undefined, { includeDefaults: true }), "V4.1 Flash · 1M");
  const ruText = renderText(popup, cx);
  assert.ok(ruText.includes("Модель API"));
  assert.ok(ruText.includes("DeepSeek-V4.1-Flash · deepseek-flash[1m]"));

  click("model-deepseek-v4-pro[1m]");
  click("effort-high");
  assert.deepEqual(buildAgentArgs("deepseek"), ["--model", "deepseek-v4-pro[1m]", "--effort", "high"]);
  assert.equal(describeAgentOptions("deepseek", undefined, { includeDefaults: true }), "V4 Pro · 1M · Высокая");
  selectLanguage("en");
  const enText = renderText(popup, cx);
  assert.ok(enText.includes("API model"));
  assert.ok(enText.includes("DeepSeek-V4-Pro · deepseek-v4-pro[1m]"));

  // Legacy retired model IDs fall back cleanly to the default Flash 1M model.
  assert.deepEqual(buildAgentArgs("deepseek", { model: "deepseek-chat" }), ["--model", "deepseek-flash[1m]"]);
  assert.deepEqual(buildAgentArgs("deepseek", { model: "deepseek-reasoner" }), ["--model", "deepseek-flash[1m]"]);

  renderButtons(popup, cx).get("opt-reset")({}, cx);
  assert.deepEqual(buildAgentArgs("deepseek"), ["--model", "deepseek-flash[1m]"]);
});

test("DeepSeek API model import updates popup and team choices and rejects malformed entries", async t => {
  const { popup, cx, click } = deepSeekPopup(t);
  const home = mkdtempSync(join(tmpdir(), "herdr-ds-models-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  host.appHomeDir = home;

  assert.deepEqual(parseDeepSeekModels({
    data: [
      null,
      { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash-1214", context_window: 1048576 },
      { id: "deepseek-flash", name: "Duplicate" },
      { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro-0813", context_window: 1048576 },
      { id: "deepseek-bad --arg", name: "Bad" },
      { id: "gpt-9", name: "Other" },
      { id: "deepseek-v5-mini", name: "DeepSeek-V5-Mini\nInjected", context_window: 128000 },
    ],
  }), [
    { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash-1214", contextWindow: 1048576 },
    { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro-0813", contextWindow: 1048576 },
    { id: "deepseek-v5-mini", contextWindow: 128000 },
  ]);

  let response = {
    code: 0,
    stdout: JSON.stringify({
      state: "ok",
      models: [
        { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash-1214", contextWindow: 1048576 },
        { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro-0813", contextWindow: 1048576 },
        { id: "deepseek-v5-pro", name: "DeepSeek-V5-Pro", contextWindow: 1048576 },
        { id: "deepseek-bad --arg", name: "Bad" },
      ],
    }),
  };
  const prevExecLocal = host.execLocal;
  t.after(() => { host.execLocal = prevExecLocal; });
  host.execLocal = async (program, args) => {
    assert.equal(program, "node");
    assert.deepEqual(args.slice(-2), ["models", "deepseek"]);
    return response;
  };

  click("load");
  await cx.drain();
  assert.match(host.notifications.at(-1).body, / · 3$/);
  assert.ok(renderButtons(popup, cx).has("opt-deepseek-model-deepseek-v5-pro[1m]"));
  assert.equal(renderButtons(popup, cx).has("opt-deepseek-model-deepseek-bad --arg"), false);
  assert.ok(renderText(popup, cx).includes("DeepSeek-V4.1-Flash-1214 · deepseek-flash[1m] · API"));

  click("model-deepseek-v5-pro[1m]");
  assert.deepEqual(buildAgentArgs("deepseek"), ["--model", "deepseek-v5-pro[1m]"]);

  const form = new Orchestration();
  form.init({ folder: home }, cx);
  renderButtons(form, cx).get("implement-deepseek")({}, cx);
  renderButtons(form, cx).get("orch-toggle-implement")({}, cx);
  assert.ok(renderButtons(form, cx).has("orch-implement-deepseek-model-deepseek-v5-pro[1m]"));
  assert.ok(renderButtons(form, cx).has("orch-models-implement"));
  form.close();

  // Failed refresh must not wipe previously loaded models.
  response = { code: 0, stdout: JSON.stringify({ state: "badKey" }) };
  click("load");
  await cx.drain();
  assert.equal(getAgentOptions("deepseek").model, "deepseek-v5-pro[1m]");
  assert.ok(host.notifications.at(-1).body.includes("отклонён"));

  host.space = { id: "s1", active: true, machine: "remote", folder: "/project" };
  assert.equal(renderButtons(popup, cx).has("opt-deepseek-load"), false);
});

if (process.platform === "win32") {
  test("Windows deepseek.ps1 builds model-matched Claude settings with Flash/Pro slots and validates models", async t => {
    const root = mkdtempSync(join(tmpdir(), "herdr-ds-ps1-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const script = join(process.cwd(), "mods", "herdr-ru-en", "deepseek.ps1");
    const capture = join(root, "capture.cjs");
    writeFileSync(capture, `
      const fs = require("node:fs");
      const args = process.argv.slice(2);
      const settingsArg = args[args.indexOf("--settings") + 1];
      const settings = fs.existsSync(settingsArg) ? JSON.parse(fs.readFileSync(settingsArg, "utf8")) : JSON.parse(settingsArg);
      process.stdout.write(JSON.stringify({
        args,
        settings,
        baseUrl: process.env.ANTHROPIC_BASE_URL,
        hasToken: Boolean(process.env.ANTHROPIC_AUTH_TOKEN),
      }));
    `);
    const shim = join(root, "claude.cmd");
    writeFileSync(shim, `@"${process.execPath}" "${capture}" %*\r\n`);

    const runLauncher = async model => {
      const cmd = [
        `$env:PATH = '${root.replaceAll("'", "''")};' + $env:PATH`,
        `$env:LOCALAPPDATA = '${root.replaceAll("'", "''")}'`,
        `$env:DEEPSEEK_API_KEY = 'sk-test-dummy-key'`,
        `& '${script.replaceAll("'", "''")}' -UiLanguage en -Model '${model.replaceAll("'", "''")}'`,
      ].join("; ");
      return await exec("powershell.exe", ["-NoLogo", "-NoProfile", "-Command", cmd], { cwd: root });
    };

    const pro = await runLauncher("deepseek-v4-pro[1m]");
    assert.equal(pro.code, 0, pro.stderr);
    const proPayload = JSON.parse(pro.stdout.trim().split(/\r?\n/).at(-1));
    assert.equal(proPayload.baseUrl, "https://api.deepseek.com/anthropic");
    assert.equal(proPayload.hasToken, true);
    const proSettings = proPayload.settings;
    assert.equal(proSettings.model, "deepseek-v4-pro[1m]");
    assert.equal(proSettings.env.ANTHROPIC_MODEL, "deepseek-v4-pro[1m]");
    assert.equal(proSettings.env.ANTHROPIC_DEFAULT_OPUS_MODEL, "deepseek-v4-pro[1m]");
    assert.equal(proSettings.env.ANTHROPIC_DEFAULT_SONNET_MODEL, "deepseek-flash[1m]");
    assert.equal(proSettings.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, "deepseek-flash");
    assert.equal(proSettings.env.CLAUDE_CODE_SUBAGENT_MODEL, "deepseek-flash");
    assert.equal(proSettings.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, "786432");
    assert.equal(proPayload.args[proPayload.args.indexOf("--model") + 1], "deepseek-v4-pro[1m]");
    assert.equal(existsSync(proPayload.args[proPayload.args.indexOf("--settings") + 1]), false);

    const flash = await runLauncher("deepseek-flash");
    assert.equal(flash.code, 0, flash.stderr);
    const flashPayload = JSON.parse(flash.stdout.trim().split(/\r?\n/).at(-1));
    const flashSettings = flashPayload.settings;
    assert.equal(flashSettings.model, "deepseek-flash");
    assert.equal(flashSettings.env.ANTHROPIC_MODEL, "deepseek-flash");
    assert.equal(flashSettings.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, undefined);

    const invalid = await runLauncher("deepseek-flash --bad");
    assert.notEqual(invalid.code, 0);
  });
}
