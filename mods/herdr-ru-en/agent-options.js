import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, shared, setShared, theme } from "herdr";
import { tr } from "./language.js";
import { activeSpace, sshProject } from "./projects.js";
import { launchMenuScope, openLaunchMenu } from "./launch-menu-entry.js";
import { startAgent } from "./launchers.js";
import { contextProject, selectedFiles } from "./context-files.js";
import { openContextDialog } from "./context-panel.js";
import { codexContextWindow, codexModels, codexWindowLabel, loadCodexModels, withCodexModels } from "./codex-models.js";

export { loadCodexModels };

const OPTIONS_KEY = "herdr-customs.ru-en.agent-options";
// Let each Codex TUI report its own live usage. Put context before long paths and titles.
const codexStatusLine = "tui.status_line=['model-with-reasoning','context-remaining','context-window-size','current-dir','thread-name']";

export const CONFIGURABLE_AGENTS = new Set(["agy", "deepseek", "codex", "claude"]);

export const AGENT_SCHEMAS = {
  agy: {
    name: "AGY",
    defaults: { model: "gemini-4-neon", effort: "xhigh" },
    models: [
      { id: "default", label: "Default" },
      { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"] },
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon", efforts: ["low", "medium", "high"] },
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", efforts: ["low", "medium", "high", "xhigh"] },
      { id: "gemini-pro-orchestrator-neon", label: "Orchestrator Neon" },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", efforts: ["low", "medium", "high"] },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", efforts: ["low", "medium", "high"] },
    ],
    efforts: [
      { id: "default", label: "Default" },
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "xhigh", label: "XHigh" },
      { id: "max", label: "Max" },
    ],
    permissions: [
      { id: "default", label: "Standard" },
      { id: "plan", label: "Plan only" },
      { id: "accept-edits", label: "Accept edits" },
      { id: "auto", label: "Auto" },
      { id: "full", label: "Full access", danger: true },
    ],
  },
  deepseek: {
    name: "DeepSeek",
    models: [
      { id: "deepseek-flash[1m]", label: "Flash 1M" },
      { id: "deepseek-flash", label: "Flash" },
      { id: "deepseek-chat", label: "Chat" },
      { id: "deepseek-reasoner", label: "Reasoner" },
    ],
    efforts: [
      { id: "default", label: "Default" },
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "xhigh", label: "XHigh" },
      { id: "max", label: "Max" },
    ],
    permissions: [
      { id: "default", label: "Standard" },
      { id: "plan", label: "Plan only" },
      { id: "acceptEdits", label: "Accept edits" },
      { id: "auto", label: "Auto" },
      { id: "full", label: "Full access", danger: true },
    ],
  },
  codex: {
    name: "Codex",
    defaults: { model: "gpt-6.3-astra", effort: "max" },
    get models() { return codexModels(); },
    efforts: [
      { id: "default", label: "Default" },
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "xhigh", label: "XHigh" },
      { id: "max", label: "Max" },
      { id: "ultra", label: "Ultra" },
      { id: "persistent", label: "Persistent" },
    ],
    permissions: [
      { id: "default", label: "Standard" },
      { id: "read-only", label: "Read-only" },
      { id: "workspace", label: "Workspace" },
      { id: "auto", label: "Auto" },
      { id: "full", label: "Full access", danger: true },
    ],
  },
  claude: {
    name: "Claude",
    models: [
      { id: "default", label: "Default" },
      { id: "opus", label: "Opus" },
      { id: "sonnet", label: "Sonnet" },
      { id: "haiku", label: "Haiku" },
      { id: "fable", label: "Fable" },
    ],
    efforts: [
      { id: "default", label: "Default" },
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "xhigh", label: "XHigh" },
      { id: "max", label: "Max" },
    ],
    permissions: [
      { id: "default", label: "Standard" },
      { id: "plan", label: "Plan only" },
      { id: "acceptEdits", label: "Accept edits" },
      { id: "auto", label: "Auto" },
      { id: "full", label: "Full access", danger: true },
    ],
  },
};

export function agentEffortsForModel(agentId, modelId) {
  const schema = AGENT_SCHEMAS[agentId];
  if (!schema) return [];
  const { models, efforts } = schema;
  const model = models.find(item => item.id === modelId) ?? models[0];
  if (Array.isArray(model?.efforts)) {
    return efforts.filter(item => item.id === "default" || model.efforts.includes(item.id));
  }
  return efforts;
}

export function defaultAgentOptions(agentId) {
  return normalizeAgentOptions(agentId);
}

export function normalizeAgentOptions(agentId, raw, fallback) {
  const schema = AGENT_SCHEMAS[agentId];
  if (!schema) return { model: "default", effort: "default", permission: "default" };
  const defaults = schema.defaults ?? {};
  const options = raw && typeof raw === "object" ? raw : {};
  const resolve = (field, choices, initial) => {
    const saved = choices.find(item => item.id === options[field]);
    const inherited = choices.find(item => item.id === (fallback?.[field] ?? initial));
    return saved?.id ?? inherited?.id ?? choices[0].id;
  };
  const model = resolve("model", schema.models, defaults.model);
  const preferredEffort = model === defaults.model ? defaults.effort : undefined;
  return {
    model,
    effort: resolve("effort", agentEffortsForModel(agentId, model), preferredEffort),
    permission: resolve("permission", schema.permissions),
  };
}

export function getAgentOptions(agentId) {
  const all = shared(OPTIONS_KEY);
  const saved = all && typeof all === "object" ? all[agentId] : null;
  return normalizeAgentOptions(agentId, saved);
}

export function setAgentOptions(agentId, patch) {
  const all = shared(OPTIONS_KEY);
  const base = all && typeof all === "object" ? all : {};
  const next = normalizeAgentOptions(agentId, patch, getAgentOptions(agentId));
  setShared(OPTIONS_KEY, { ...base, [agentId]: next });
  return next;
}

export function agentOptionLabels(agentId, opts = getAgentOptions(agentId)) {
  const schema = AGENT_SCHEMAS[agentId];
  if (!schema) return null;
  const normalized = normalizeAgentOptions(agentId, opts);
  return {
    model: schema.models.find(x => x.id === normalized.model) ?? schema.models[0],
    effort: schema.efforts.find(x => x.id === normalized.effort) ?? schema.efforts[0],
    permission: schema.permissions.find(x => x.id === normalized.permission) ?? schema.permissions[0],
  };
}

export function hasCustomOptions(agentId) {
  if (!CONFIGURABLE_AGENTS.has(agentId)) return false;
  const cur = getAgentOptions(agentId);
  const def = defaultAgentOptions(agentId);
  return cur.model !== def.model || cur.effort !== def.effort || cur.permission !== def.permission;
}

export function describeAgentOptions(agentId, opts = getAgentOptions(agentId), { includeDefaults = false } = {}) {
  const schema = AGENT_SCHEMAS[agentId];
  if (!schema) return "";
  const def = defaultAgentOptions(agentId);
  const parts = [];
  if (includeDefaults || opts.model !== def.model) {
    const m = schema.models.find(x => x.id === opts.model);
    if (m) parts.push(tr(m.label));
  }
  if (includeDefaults || opts.effort !== def.effort) {
    const e = schema.efforts.find(x => x.id === opts.effort);
    if (e) parts.push(tr(e.label));
  }
  if (opts.permission !== def.permission) {
    const p = schema.permissions.find(x => x.id === opts.permission);
    if (p) parts.push(tr(p.label));
  }
  return parts.join(" · ");
}

function resolveAgyModel(modelId, effort) {
  const entry = AGENT_SCHEMAS.agy.models.find(m => m.id === modelId);
  if (!entry || modelId === "default") return null;
  if (!entry.efforts) return modelId;
  const wanted = effort === "default" ? "medium" : effort;
  if (entry.efforts.includes(wanted)) return `${modelId}-${wanted}`;
  return `${modelId}-${entry.efforts[entry.efforts.length - 1]}`;
}

export function buildAgentArgs(agentId, opts = getAgentOptions(agentId), { ssh = false, run } = {}) {
  if (agentId === "agy") {
    const { model, effort, permission } = normalizeAgentOptions(agentId, opts);
    const args = [...(run ?? ["agy"])];
    const resolvedModel = resolveAgyModel(model, effort);
    if (resolvedModel) args.push("--model", resolvedModel);
    if (effort !== "default") args.push("--effort", effort);
    if (permission === "full") args.push("--dangerously-skip-permissions");
    else if (permission !== "default") args.push("--mode", permission);
    return args;
  }

  if (agentId === "codex") {
    const { model, effort, permission } = normalizeAgentOptions(agentId, opts);
    const args = [...(run ?? ["codex"])];
    if (!args.includes("--no-daemon")) args.push("--no-daemon");
    if (model !== "default") args.push("-m", model);
    if (effort !== "default") args.push("-c", `model_reasoning_effort="${effort}"`);
    args.push("-c", `model_context_window=${codexContextWindow(model)}`, "-c", codexStatusLine);
    if (ssh && permission !== "full") {
      const base = ["workspace", "auto"].includes(permission) ? ":workspace" : ":read-only";
      args.push("-c", "default_permissions=herdr-ssh", "-c", `permissions.herdr-ssh.extends=${base}`,
        "-c", "permissions.herdr-ssh.network.enabled=true");
      if (permission !== "default") args.push("-a", "on-request");
      if (permission === "auto") args.push("-c", "approvals_reviewer=auto_review");
      return args;
    }
    if (permission === "read-only") args.push("-s", "read-only", "-a", "on-request");
    else if (permission === "workspace") args.push("-s", "workspace-write", "-a", "on-request");
    else if (permission === "auto") args.push("--approve-for-me");
    else if (permission === "full") args.push("--dangerously-bypass-approvals-and-sandbox");
    return args;
  }

  if (agentId === "deepseek") {
    const { model, effort, permission } = normalizeAgentOptions(agentId, opts);
    const args = ["--model", model || "deepseek-flash[1m]"];
    if (effort !== "default") args.push("--effort", effort);
    if (permission === "full") args.push("--dangerously-skip-permissions");
    else if (permission !== "default") args.push("--permission-mode", permission);
    return args;
  }

  if (agentId === "claude") {
    const { model, effort, permission } = normalizeAgentOptions(agentId, opts);
    const args = [...(run ?? ["claude"])];
    if (model !== "default") args.push("--model", model);
    if (effort !== "default") args.push("--effort", effort);
    if (permission === "full") args.push("--dangerously-skip-permissions");
    else if (permission !== "default") args.push("--permission-mode", permission);
    return args;
  }

  return null;
}

export default class AgentOptionsPopup {
  init(options, cx) {
    this.agentId = CONFIGURABLE_AGENTS.has(options?.agent) ? options.agent : "agy";
    this.overlay = options?.overlay;
    this.fromLaunch = options?.fromLaunch === true;
    this.launchScope = this.fromLaunch ? options.launchScope : undefined;
    this.launcher = this.fromLaunch && options.launcher?.id === this.agentId ? options.launcher : this.agentId;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  close() {
    this.handle?.release();
  }

  dismiss() {
    closeOverlay(this.overlay ?? props()?.overlay);
  }

  backToLaunch() {
    this.dismiss();
    openLaunchMenu();
  }

  render() {
    return withCodexModels(() => this.optionsView());
  }

  optionsView() {
    const t = theme();
    const schema = AGENT_SCHEMAS[this.agentId];
    const opts = getAgentOptions(this.agentId);
    const custom = hasCustomOptions(this.agentId);
    const project = contextProject();
    const ssh = Boolean(sshProject(activeSpace()));
    const rawArgs = buildAgentArgs(this.agentId, opts, { ssh }) ?? [];
    const preview = (this.agentId === "deepseek" ? ["deepseek", ...rawArgs] : rawArgs).join(" ");

    const chip = (id, label, active, danger, onClick) => {
      const activeBg = danger ? t.ansi1 + "28" : t.selected;
      const activeBorder = danger ? t.ansi1 : t.accent;
      const activeFg = danger ? t.ansi1 : t.foreground;
      return Button.new(id)
        .tab_index(0)
        .h(26)
        .px(9)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(6)
        .border(1)
        .border_color(active ? activeBorder : t.border)
        .bg(active ? activeBg : t.surface)
        .text_size(11.5)
        .text_color(active ? activeFg : t.muted)
        .cursor_pointer()
        .hover(s => s.bg(active ? activeBg : t.hover).text_color(danger ? t.ansi1 : t.foreground))
        .on_click(onClick)
        .child(tr(label));
    };

    const section = (title, items, field) => v_flex().flex_none().gap(6)
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(11).font_medium().text_color(t.muted).child(tr(title)))
        .when(field === "model" && this.agentId === "codex" && !activeSpace()?.machine,
          row => row.child(chip("opt-codex-load", "Load CLI models", false, false, (_e, cx) => loadCodexModels(cx)))))
      .child(h_flex().flex_wrap().gap(5)
        .children(items.map(item =>
          chip(
            `opt-${this.agentId}-${field}-${item.id}`,
            item.label,
            opts[field] === item.id,
            Boolean(item.danger),
            (_e, cx) => { setAgentOptions(this.agentId, { [field]: item.id }); cx.notify(); }
          )
        )));

    return v_flex()
      .id("agent-options-popup")
      .size_full()
      .bg(t.popover ?? t.background)
      .text_color(t.foreground)
      .rounded(10)
      .border_1()
      .border_color(t.border)
      .overflow_hidden()
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.dismiss(); cx.stop_propagation(); }
      })
      // Header
      .child(h_flex().h(38).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .when(this.fromLaunch, el => el.child(
          Button.new("opt-back-launch").tab_index(0).h(25).px(7).flex_none().rounded(6)
            .text_size(11.5).text_color(t.accent).hover(style => style.bg(t.hover))
            .accessibility_label(tr("Back to launch")).on_click(() => this.backToLaunch()).child("← " + tr("Back to launch"))))
        .child(div().min_w(0).truncate().font_semibold().text_size(13).child(`${schema.name} · ${tr("Options")}`))
        .child(div().flex_1())
        .when(custom, el => el.child(
          div().id("opt-reset").px(7).py(2).rounded(5).text_size(11).text_color(t.muted).cursor_pointer()
            .hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { setAgentOptions(this.agentId, defaultAgentOptions(this.agentId)); cx.notify(); })
            .child(tr("Reset"))
        ))
        .child(div().id("opt-close").size(22).flex().items_center().justify_center().rounded(5).text_size(14)
          .text_color(t.dim).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.dismiss()).child("×")))
      // Body
      .child(v_flex().id("agent-options-body").flex_1().min_h(0).overflow_y_scrollbar().mode("always").p(12).gap(14)
        .child(section("Model", schema.models, "model"))
        .child(section("Reasoning effort", agentEffortsForModel(this.agentId, opts.model), "effort"))
        .child(section("Permissions", schema.permissions, "permission"))
        .when(Boolean(project), el => el.child(
          Button.new("opt-context").tab_index(0).h(27).px(8).flex_none().items_center().rounded(6).border_1()
            .border_color(t.border).text_size(12).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click(() => { this.dismiss(); openContextDialog(project, this.agentId); })
            .child(tr("Agent context") + " · " + selectedFiles(project, this.agentId).length))))
      // Footer: preview + launch
      .child(v_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border).bg(t.raised)
        .when(this.agentId === "codex", el => el.child(
          h_flex().items_center().justify_between().text_size(12)
            .child(div().text_color(t.muted).child(tr("Max context window")))
            .child(div().font_semibold().text_color(t.accent).child(codexWindowLabel(opts.model)))))
        .child(div().w_full().truncate().text_size(10.5).text_color(t.dim).tooltip(preview).child(preview))
        .child(h_flex().gap(8).justify_end()
          .child(Button.new("opt-done").tab_index(0).h(28).px(12).flex().items_center().rounded(6).border_1().border_color(t.border)
            .bg(t.surface).text_size(12).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click(() => this.dismiss()).child(tr("Done")))
          .child(
            Button.new("opt-launch").tab_index(0).h(28).px(12).flex().items_center().rounded(6)
              .bg(t.solid).text_size(12).text_color(t.solid_foreground).font_medium().cursor_pointer()
              .on_click((_e, cx) => {
                if (this.launchScope && launchMenuScope() !== this.launchScope) return this.backToLaunch();
                startAgent(this.launcher, false, cx, () => this.dismiss());
              })
              .child(`${tr("Launch")} ${schema.name}`)
          )));
  }
}
