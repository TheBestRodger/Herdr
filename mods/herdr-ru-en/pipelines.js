import { shared, setShared } from "herdr";
import { defaultAgentOptions, getAgentOptions, normalizeAgentOptions } from "./agent-settings.js";
import { roleSkills } from "./context-files.js";
import { agentPresets } from "./projects.js";

export const preferencesKey = "herdr-customs.ru-en.orchestration";
const libraryKey = preferencesKey + ".pipelines";
export const agents = Object.fromEntries(agentPresets.map(agent => [agent.id, agent]));
export const modes = [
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
  return {
    managed: saved?.managed !== false,
    mode: modes.some(mode => mode.id === saved?.mode) ? saved.mode : modes[0].id,
    reviewStrategy: strategyFor({ reviewStrategy: saved?.reviewStrategy, reviewStages }).id,
    implementer: slot("implement", saved?.implement, saved?.options?.implement),
    reviewStages,
    tester: slot("test", saved?.test, saved?.options?.test),
  };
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
  return {
    managed: team.managed !== false,
    mode: team.mode, reviewStrategy: strategyFor(team).id, implement: team.implementer.agent, test: team.tester.agent,
    options: {
      implement: copyOptions("implement", team.implementer, pin),
      test: copyOptions("test", team.tester, pin),
    },
    reviewStages: team.reviewStages.map(stage => cloneReviewStage(stage, pin)),
  };
}

// The preview, history and launch all use the same normalized role choices.
export function teamRoles(team) {
  const role = (slot, kind) => ({ id: slot.agent, options: selectedOptions(kind, slot) });
  return [
    { ...role(team.implementer, "implement"), role: "Implementer", stage: "lead",
      skills: team.managed ? [roleSkills.implement] : [roleSkills.orchestration, roleSkills.implement] },
    ...team.reviewStages.map((slot, index) => ({
      ...role(slot, "review"), role: "Reviewer", stage: "review-" + (index + 1),
      round: index + 1, focus: slot.focus ?? "general", skills: [roleSkills.review],
    })),
    ...(team.tester.agent ? [{ ...role(team.tester, "test"), role: "Tester", stage: "test", skills: [roleSkills.test] }] : []),
  ];
}

const astra = { model: "gpt-6.3-astra", effort: "high" };
const neon = { model: "gemini-4-neon", effort: "high" };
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
    description: "Codex and Gemini 4 Neon compare findings. Astra applies agreed fixes, Codex tests.",
    settings: {
      mode: "review-first", reviewStrategy: "consensus", implement: "codex", test: "codex",
      options: { implement: { codex: astra } },
      reviewStages: [
        { agent: "codex", options: { codex: { ...astra, permission: "read-only" } } },
        { agent: "agy", options: { agy: { ...neon, permission: "plan" } } },
      ],
    },
  },
  {
    id: "parallel", title: "Parallel review", description: "AGY, Claude and Codex review together. Astra fixes, Codex tests.",
    settings: {
      mode: "review-first", reviewStrategy: "parallel", implement: "codex", test: "codex",
      options: { implement: { codex: astra } },
      reviewStages: [
        { agent: "agy", focus: "correctness" }, { agent: "claude", focus: "security" },
        { agent: "codex", focus: "performance" },
      ],
    },
  },
];

export function savedPipelines() {
  const entries = shared(libraryKey);
  return Array.isArray(entries) ? entries.filter(entry => typeof entry?.name === "string" && entry.name.trim()
    && entry.settings && typeof entry.settings === "object" && !Array.isArray(entry.settings)) : [];
}

export function savePipeline(name, team) {
  const other = savedPipelines().filter(entry => entry.name !== name);
  setShared(libraryKey, team ? [{ name, settings: pipelineSettings(team, true) }, ...other] : other);
}
