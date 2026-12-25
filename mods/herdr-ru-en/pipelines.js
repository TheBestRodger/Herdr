import { div } from "gpui-kit";
import { settings, shared, setShared, theme } from "herdr";
import { defaultAgentOptions, getAgentOptions, normalizeAgentOptions } from "./agent-settings.js";
import { roleSkills } from "./context-files.js";
import { tr } from "./language.js";
import { agentPresets } from "./projects.js";

const windowSizes = {
  editor: { width: 700, height: 650, minWidth: 420, minHeight: 400 },
  monitor: { width: 650, height: 500, minWidth: 420, minHeight: 350 },
};

const zoom = () => settings().zoom || 1;
const fit = (n, min, max) => Math.min(max, Math.max(min, Math.round(n)));

export function dragMarker() {
  const t = theme();
  return div().relative().flex_none().w(9).h(14).tooltip(tr("Drag to move"))
    .children(Array.from({ length: 6 }, (_, index) =>
      div().absolute().left(5 * (index % 2)).top(5 * Math.floor(index / 2)).size(3).rounded(2).bg(t.dim)));
}

export class PipelineWindow {
  constructor(kind, defaultHeight = windowSizes[kind].height) {
    this.kind = kind;
    this.defaultHeight = defaultHeight;
    this.key = "herdr-customs.ru-en.orchestration.size." + kind;
    const saved = shared(this.key);
    this.width = Number.isFinite(saved?.width) ? saved.width : windowSizes[kind].width;
    this.height = Number.isFinite(saved?.height) ? saved.height : defaultHeight;
  }

  bounds() {
    const viewport = globalThis.window?.viewport_size?.();
    const scale = zoom();
    const maxWidth = viewport?.width ? Math.max(1, Math.floor(viewport.width / scale) - 16) : 4096;
    const maxHeight = viewport?.height ? Math.max(1, Math.floor(viewport.height / scale) - 16) : 4096;
    const { minWidth, minHeight } = windowSizes[this.kind];
    return { width: fit(this.width, minWidth, maxWidth), height: fit(this.height, minHeight, maxHeight),
      minWidth, minHeight, maxWidth, maxHeight };
  }

  start(axis, size, event, cx) {
    cx.stop_propagation();
    if (event.click_count === 2) {
      this.drag = null;
      this.width = windowSizes[this.kind].width;
      this.height = this.defaultHeight;
      this.save();
    } else {
      this.drag = { axis, size, point: event.position, scale: zoom() };
    }
    cx.notify();
  }

  move(event, cx) {
    if (!this.drag) return;
    if (event.pressed_button !== "left") return this.end(cx);
    const { axis, size, point, scale } = this.drag;
    if (axis !== "bottom") this.width = fit(size.width + (event.position.x - point.x) / scale, size.minWidth, size.maxWidth);
    if (axis !== "right") this.height = fit(size.height + (event.position.y - point.y) / scale, size.minHeight, size.maxHeight);
    cx.notify();
  }

  save() {
    setShared(this.key, { width: this.width, height: this.height });
  }

  end(cx) {
    if (!this.drag) return;
    this.drag = null;
    this.save();
    cx.notify();
  }

  render(content, compact = false) {
    const t = theme(), size = this.bounds();
    const grip = axis => div().id(this.kind + "-resize-" + axis).absolute()
      .on_mouse_down("left", (event, cx) => this.start(axis, size, event, cx));
    const frame = div().id(this.kind + "-window").relative().w(size.width)
      .when(!compact, el => el.h(size.height))
      .on_window_mouse_move((event, cx) => this.move(event, cx))
      .on_window_mouse_up("left", (_event, cx) => this.end(cx))
      .child(content({ width: size.width, height: compact ? null : size.height }))
      .child(grip("right").right(0).top(0).bottom(compact ? 0 : 16).w(6).cursor_ew_resize());
    if (compact) return frame;
    return frame
      .child(grip("bottom").left(0).right(16).bottom(0).h(6).cursor_ns_resize())
      .child(grip("corner").right(0).bottom(0).size(16).cursor_nwse_resize()
        .tooltip(tr("Drag to resize. Double-click to reset the size."))
        .rounded(4).hover(style => style.bg(t.hover))
        .children([0, 1, 2].flatMap(x => Array.from({ length: 3 - x }, (_, y) =>
          div().absolute().right(3 + 4 * x).bottom(3 + 4 * y).size(2).rounded(1).bg(this.drag ? t.accent : t.dim)))));
  }
}

export const preferencesKey = "herdr-customs.ru-en.orchestration";
const libraryKey = preferencesKey + ".pipelines";
export const agents = Object.fromEntries(agentPresets.map(agent => [agent.id, agent]));
export const reviewOnlyHint = "Reviewers work independently, then discuss findings in Herdr. You settle disputes. No code changes.";
export const modes = [
  { id: "review-only", label: "Review only" },
  { id: "review-first", label: "Review → Fix → Test", noTest: "Review → Fix" },
  { id: "implement-first", label: "Implement → Review → Test", noTest: "Implement → Review" },
];
export const reviewStrategies = [
  { id: "sequential", label: "Sequential", hint: "Fixes between rounds. Clean repeats may be skipped." },
  { id: "parallel", label: "Parallel", hint: "Up to 3 reviewers at once. Fixes after all reports." },
  { id: "consensus", label: "Consensus", hint: "Independent reviews, then discussion. Only agreed fixes go into the PR." },
];

export function strategyFor({ reviewStrategy, reviewStages }) {
  return (reviewStages?.length > 1 && reviewStrategies.find(item => item.id === reviewStrategy)) || reviewStrategies[0];
}

export const reviewFocuses = [
  { id: "general", label: "General" },
  { id: "correctness", label: "Correctness" },
  { id: "security", label: "Security" },
  { id: "performance", label: "Performance" },
  { id: "tests", label: "Test coverage" },
];
export const MAX_REVIEW_ROUNDS = 10;

const defaultPermission = {
  codex: { implement: "workspace", review: "read-only", test: "workspace" },
  agy: { implement: "accept-edits", review: "plan", test: "default" },
  deepseek: { implement: "acceptEdits", review: "plan", test: "default" },
  claude: { implement: "acceptEdits", review: "plan", test: "default" },
};

export function roleDefaults(role, agentId, base = defaultAgentOptions(agentId)) {
  return normalizeAgentOptions(agentId, { permission: defaultPermission[agentId]?.[role] }, base);
}

export function initialRoleOptions(role, agentId) {
  return roleDefaults(role, agentId, getAgentOptions(agentId));
}

export function selectedOptions(role, { agent, options }) {
  return agent ? normalizeAgentOptions(agent, options[agent], initialRoleOptions(role, agent)) : null;
}

function slot(role, id, byAgent) {
  const fallback = role === "review" ? "agy" : "codex";
  const known = typeof id === "string" && Object.hasOwn(agents, id);
  const agent = known || (role === "test" && id === "") ? id : fallback;
  const options = {};
  for (const key of Object.keys(agents)) {
    const raw = byAgent?.[key];
    if (raw && typeof raw === "object") options[key] = normalizeAgentOptions(key, raw, initialRoleOptions(role, key));
  }
  return { agent, options };
}

function focusSetting(focus) {
  return focus !== "general" && reviewFocuses.some(item => item.id === focus) ? { focus } : {};
}

// The mode controls the workflow. Each reviewer's client settings stay independent.
export function useReviewOnly(team) {
  team.mode = "review-only";
  team.managed = true;
  team.reviewStrategy = "consensus";
  if (team.reviewStages.length === 1) {
    team.reviewStages.push(slot("review", team.reviewStages[0].agent === "codex" ? "agy" : "codex"));
  }
}

export function loadPipeline(saved) {
  const reviewStages = [];
  if (Array.isArray(saved?.reviewStages)) {
    for (const stage of saved.reviewStages) {
      if (reviewStages.length >= MAX_REVIEW_ROUNDS) break;
      if (!stage || typeof stage !== "object" || Array.isArray(stage)) continue;
      reviewStages.push({ ...slot("review", stage.agent, stage.options), ...focusSetting(stage.focus) });
    }
  }
  if (!reviewStages.length) reviewStages.push(slot("review", saved?.review, saved?.options?.review));
  const team = {
    managed: saved?.managed !== false,
    mode: modes.some(mode => mode.id === saved?.mode) ? saved.mode : "review-first",
    reviewStrategy: strategyFor({ reviewStrategy: saved?.reviewStrategy, reviewStages }).id,
    implementer: slot("implement", saved?.implement, saved?.options?.implement),
    reviewStages,
    tester: slot("test", saved?.test, saved?.options?.test),
  };
  if (team.mode === "review-only") useReviewOnly(team);
  return team;
}

// Last-used settings inherit the global model until customized. Named pipelines pin
// the effective options, even if the global model changes after the user saves.
function copyOptions(role, stage, pin) {
  if (pin) return stage.agent ? { [stage.agent]: selectedOptions(role, stage) } : {};
  return Object.fromEntries(Object.entries(stage.options).map(([id, opts]) => [id, { ...opts }]));
}

export function cloneReviewStage(stage, pin = false) {
  return { agent: stage.agent, options: copyOptions("review", stage, pin), ...focusSetting(stage.focus) };
}

export function pipelineSettings(team, pin = false) {
  const reviewStages = team.reviewStages.map(stage => cloneReviewStage(stage, pin));
  if (team.mode === "review-only") {
    const settings = { reviewStages };
    useReviewOnly(settings);
    return settings;
  }
  return {
    managed: team.managed !== false,
    mode: team.mode, reviewStrategy: strategyFor(team).id, implement: team.implementer.agent, test: team.tester.agent,
    options: {
      implement: copyOptions("implement", team.implementer, pin),
      test: copyOptions("test", team.tester, pin),
    },
    reviewStages,
  };
}

// The preview, history and launch all use the same normalized role choices.
export function teamRoles(team) {
  const role = (slot, kind) => ({ id: slot.agent, options: selectedOptions(kind, slot) });
  const reviewers = team.reviewStages.map((slot, index) => ({
    ...role(slot, "review"), role: "Reviewer", stage: "review-" + (index + 1),
    round: index + 1, focus: slot.focus ?? "general", skills: [roleSkills.review],
  }));
  if (team.mode === "review-only") return reviewers;
  return [
    { ...role(team.implementer, "implement"), role: "Implementer", stage: "lead",
      skills: team.managed ? [roleSkills.implement] : [roleSkills.orchestration, roleSkills.implement] },
    ...reviewers,
    ...(team.tester.agent ? [{ ...role(team.tester, "test"), role: "Tester", stage: "test", skills: [roleSkills.test] }] : []),
  ];
}

const astra = { model: "gpt-6.3-astra", effort: "high" };
const neon = { model: "gemini-4-neon", effort: "high" };
const parallelReviewers = [
  { agent: "agy", focus: "correctness" }, { agent: "claude", focus: "security" },
  { agent: "codex", focus: "performance" },
];
export const templates = [
  {
    id: "quick", title: "Quick fix", description: "Codex reviews and fixes the code. No separate tester.",
    settings: { mode: "review-first", implement: "codex", review: "codex", test: "" },
  },
  {
    id: "feature", title: "New feature", description: "Astra implements, Claude checks correctness, Codex tests.",
    settings: {
      mode: "implement-first", implement: "codex", test: "codex", options: { implement: { codex: astra } },
      reviewStages: [{ agent: "claude", focus: "correctness" }],
    },
  },
  {
    id: "consensus", title: "PR consensus · Codex + Neon",
    description: "Codex and Gemini 4 Neon review independently and discuss findings. You settle disputes.",
    settings: {
      mode: "review-only", reviewStrategy: "consensus",
      reviewStages: [
        { agent: "codex", options: { codex: { ...astra, permission: "read-only" } } },
        { agent: "agy", options: { agy: { ...neon, permission: "plan" } } },
      ],
    },
  },
  {
    id: "parallel", title: "Parallel review",
    description: "AGY, Claude and Codex review independently and discuss findings. You settle disputes.",
    settings: { mode: "review-only", reviewStrategy: "consensus", reviewStages: parallelReviewers },
  },
];

// Older versions had no way to select review without fixes. Keep the user's
// reviewers for managed consensus and recognize the original parallel preset.
// Named pipelines and explicit mode choices in the new editor are unaffected.
export function lastPipeline() {
  const saved = shared(preferencesKey);
  const team = loadPipeline(saved);
  if (saved?.version || team.mode !== "review-first" || !team.managed) return team;
  if (team.reviewStrategy === "consensus") useReviewOnly(team);
  if (team.reviewStrategy === "parallel") {
    const previous = loadPipeline({
      mode: "review-first", reviewStrategy: "parallel", implement: "codex", test: "codex",
      options: { implement: { codex: astra } }, reviewStages: parallelReviewers,
    });
    if (JSON.stringify(pipelineSettings(team)) === JSON.stringify(pipelineSettings(previous))) useReviewOnly(team);
  }
  return team;
}

export function savedPipelines() {
  const entries = shared(libraryKey);
  return Array.isArray(entries) ? entries.filter(entry => typeof entry?.name === "string" && entry.name.trim()
    && entry.settings && typeof entry.settings === "object" && !Array.isArray(entry.settings)) : [];
}

export function savePipeline(name, team) {
  const other = savedPipelines().filter(entry => entry.name !== name);
  setShared(libraryKey, team ? [{ name, settings: pipelineSettings(team, true) }, ...other] : other);
}
