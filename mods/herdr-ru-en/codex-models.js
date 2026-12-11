import { home, notify, readTextFile, setShared, shared } from "herdr";
import { tr } from "./language.js";

const key = "herdr-customs.ru-en.codex-models";
const basic = ["low", "medium", "high", "xhigh", "max"];
const standard = [...basic, "ultra"];
const supported = [...standard, "persistent"];
const builtins = [
  { id: "default", label: "Default", efforts: standard },
  { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", efforts: supported },
  { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", efforts: standard },
  { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", efforts: standard },
  { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", efforts: standard },
  { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", efforts: standard },
  { id: "gpt-6-astra", label: "GPT-6 Astra", efforts: standard },
  { id: "gpt-6-sol", label: "GPT-6 Sol", efforts: standard },
  { id: "gpt-6-luna", label: "GPT-6 Luna", efforts: basic },
];

// Only model IDs and recognized reasoning levels cross from the CLI cache into shared settings.
// Validate again on read because the IDs become both button IDs and command arguments.
function modelEntry(id, levels) {
  if (typeof id !== "string" || id.length > 64 || !/^gpt-\d[0-9a-z]*(?:[.-][0-9a-z]+)*$/.test(id)) return null;
  if (!Array.isArray(levels)) return null;
  const efforts = supported.filter(level => levels.includes(level));
  if (!efforts.length) return null;
  const label = id.replace(/^gpt-/, "GPT-").replace(/-([a-z])/g, (_, ch) => " " + ch.toUpperCase());
  return { id, label, efforts };
}

// A team can normalize the same model hundreds of times in one render. Read
// the shared catalog once, then discard it so other open panels see imports.
let renderingModels;
export function withCodexModels(render) {
  if (renderingModels) return render();
  renderingModels = codexModels();
  try { return render(); } finally { renderingModels = null; }
}

export function codexModels() {
  if (renderingModels) return renderingModels;
  const saved = shared(key);
  if (!Array.isArray(saved) || !saved.length) return builtins;
  const models = new Map(builtins.map(model => [model.id, model]));
  for (const raw of saved) {
    const model = modelEntry(raw?.id, raw?.efforts);
    if (model) models.set(model.id, model);
  }
  return [...models.values()];
}

export function loadCodexModels(cx) {
  cx.spawn(async task => {
    const entries = new Map();
    try {
      const directory = home();
      const text = directory && await readTextFile(directory + "/.codex/models_cache.json");
      const rows = text && JSON.parse(text)?.models;
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (row?.visibility && row.visibility !== "list") continue;
          if (!Array.isArray(row?.supported_reasoning_levels)) continue;
          const model = modelEntry(row.slug, row.supported_reasoning_levels.map(level => level?.effort));
          if (model) entries.set(model.id, model);
        }
      }
    } catch {
      // An absent, truncated or oversized cache must not invalidate previously saved roles.
    }
    if (entries.size) {
      const models = new Map(codexModels().map(model => [model.id, model]));
      for (const [id, model] of entries) models.set(id, model);
      // Persist only additions and changed levels. Keep models referenced by older team presets.
      const changes = [...models.values()].filter(({ id, efforts }) =>
        builtins.find(model => model.id === id)?.efforts.join() !== efforts.join());
      setShared(key, changes.map(({ id, efforts }) => ({ id, efforts })));
    }
    notify({ title: "Codex", body: entries.size ? tr("Models loaded") + " · " + entries.size
      : tr("No models found in the Codex cache.") });
    task.notify();
  });
}
