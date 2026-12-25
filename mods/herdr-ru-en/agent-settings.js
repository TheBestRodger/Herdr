// Shared by the launcher, history, context and pipeline views. This module
// describes choices and builds arguments without importing a view.
import { shared, setShared } from "herdr";
import { tr } from "./language.js";
import { codexContextWindow, codexModels } from "./codex-models.js";
import { agentPresets } from "./projects.js";

export function agentLaunchId(agent) {
  const id = agent.id ?? agent.key;
  return id === "antigravity" ? "agy" : id;
}

// Window and raw SSH projects start programs on this computer. A Herdr
// machine starts them on that machine, so never guess its executables.
export function agentLaunchCatalog(discovered, { machine, failed = false } = {}) {
  const installed = new Map(), missing = new Map();
  for (const agent of discovered) {
    const id = agentLaunchId(agent);
    if (!id) continue;
    const target = agent.installed ? installed : missing;
    if (!target.has(id)) target.set(id, agent);
  }
  if (!machine) {
    for (const agent of agentPresets) {
      if (!installed.has(agent.id)) installed.set(agent.id, agent);
    }
  }
  // Keep the four local digit shortcuts stable while discovery is running.
  const launchable = machine ? [...installed.values()] : [
    ...agentPresets.map(agent => installed.get(agent.id)),
    ...[...installed].filter(([id]) => !agentPresets.some(agent => agent.id === id)).map(([, agent]) => agent),
  ];
  return {
    launchable,
    unavailable: failed ? [] : [...missing].filter(([id]) => !installed.has(id)).map(([, agent]) => agent),
  };
}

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
    // AGY variants such as gemini-4-neon-high already specify the effort.
    if (effort !== "default" && (!resolvedModel || resolvedModel === model)) args.push("--effort", effort);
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
