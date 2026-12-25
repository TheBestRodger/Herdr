import { appHome, exec, notify, setShared, shared, window } from "herdr";
import { tr } from "./language.js";

const key = "herdr-customs.ru-en.deepseek-models";
const apiIdPattern = /^deepseek-[0-9a-z]+(?:[.-][0-9a-z]+)*$/;
const modelPattern = /^deepseek-[0-9a-z]+(?:[.-][0-9a-z]+)*(?:\[1m\])?$/;
const versionPattern = /^[A-Za-z0-9 ._/+()-]{1,64}$/;
const known1m = new Set(["deepseek-flash", "deepseek-v4-pro"]);

const builtins = [
  { id: "deepseek-flash[1m]", label: "V4.1 Flash · 1M", apiId: "deepseek-flash", version: "DeepSeek-V4.1-Flash", contextWindow: 1_048_576 },
  { id: "deepseek-flash", label: "V4.1 Flash", apiId: "deepseek-flash", version: "DeepSeek-V4.1-Flash", contextWindow: 1_048_576 },
  { id: "deepseek-v4-pro[1m]", label: "V4 Pro · 1M", apiId: "deepseek-v4-pro", version: "DeepSeek-V4-Pro", contextWindow: 1_048_576 },
  { id: "deepseek-v4-pro", label: "V4 Pro", apiId: "deepseek-v4-pro", version: "DeepSeek-V4-Pro", contextWindow: 1_048_576 },
];

const builtinByApiId = new Map(builtins.filter(model => model.id === model.apiId).map(model => [model.apiId, model]));

function formatApiLabel(apiId, version) {
  const source = typeof version === "string" && versionPattern.test(version.trim())
    ? version.trim().replace(/^deepseek[-_\s]+/i, "")
    : apiId.replace(/^deepseek-/, "");
  return source
    .replace(/[-_]+/g, " ")
    .replace(/\b([a-z])/g, (_, ch) => ch.toUpperCase())
    .trim();
}

// Only recognized DeepSeek model IDs, clean display names and positive integer
// windows cross into shared settings. Validate again on read because the IDs
// become both button IDs and launcher arguments.
function modelVariants(raw) {
  const apiId = typeof raw?.id === "string" ? raw.id.trim().toLowerCase() : "";
  if (!apiId || apiId.length > 64 || !apiIdPattern.test(apiId)) return [];
  const builtin = builtinByApiId.get(apiId);
  const rawName = typeof raw?.name === "string" ? raw.name.trim() : "";
  const version = rawName && versionPattern.test(rawName) ? rawName : (builtin?.version ?? "");
  const contextWindow = Number.isSafeInteger(raw?.contextWindow) && raw.contextWindow > 0
    ? raw.contextWindow
    : builtin?.contextWindow;
  const baseLabel = version ? formatApiLabel(apiId, version) : (builtin?.label ?? formatApiLabel(apiId));
  const supports1m = (contextWindow != null && contextWindow >= 1_000_000) || known1m.has(apiId);
  const entry = {
    apiId,
    ...(version ? { version } : {}),
    ...(contextWindow ? { contextWindow } : {}),
    fromApi: true,
  };
  return supports1m
    ? [
        { ...entry, id: `${apiId}[1m]`, label: `${baseLabel} · 1M` },
        { ...entry, id: apiId, label: baseLabel },
      ]
    : [{ ...entry, id: apiId, label: baseLabel }];
}

export function isValidDeepSeekModel(id) {
  return typeof id === "string" && id.length <= 68 && modelPattern.test(id);
}

// Cache the merged catalog for a single render, matching codex-models.js.
let renderingModels;
export function withDeepSeekModels(render) {
  if (renderingModels) return render();
  renderingModels = deepSeekModels();
  try { return render(); } finally { renderingModels = null; }
}

export function deepSeekModels() {
  if (renderingModels) return renderingModels;
  const saved = shared(key);
  if (!Array.isArray(saved) || !saved.length) return builtins;
  const models = new Map(builtins.map(model => [model.id, model]));
  for (const raw of saved) {
    for (const variant of modelVariants(raw)) {
      models.set(variant.id, variant);
    }
  }
  return [...models.values()];
}

export function deepSeekModelInfo(id) {
  const list = deepSeekModels();
  return list.find(model => model.id === id) ?? list[0];
}

export function deepSeekModelSummary(id) {
  const info = deepSeekModelInfo(id);
  const name = info.version || info.apiId || info.id;
  const parts = [name, info.id];
  if (info.fromApi) parts.push("API");
  return parts.join(" · ");
}

async function fetchDeepSeekModels() {
  const args = [appHome() + "/mods/herdr-ru-en/node-helper.cjs", "models", "deepseek"];
  const options = { timeout: 20_000 };
  let response;
  try {
    response = await exec("node", args, options);
  } catch (error) {
    if (error?.code !== "ENOENT" && !/ENOENT|cannot start node\b|program not found|os error 2\b/i.test(String(error))) throw error;
    if (window()?.platform === "windows") {
      response = await exec("fnm", ["exec", "--using=default", "node", ...args], options).catch(() => null);
    }
    if (!response || response.code !== 0) return { state: "node" };
  }
  if (response.code !== 0) return { state: "unknown" };
  return JSON.parse(response.stdout);
}

export function loadDeepSeekModels(cx) {
  cx.spawn(async task => {
    let result;
    try {
      result = await fetchDeepSeekModels();
    } catch {
      result = { state: "unknown" };
    }
    if (result?.state === "key") {
      notify({ title: "DeepSeek", body: tr("No DeepSeek API key found.") });
      task.notify();
      return;
    }
    if (result?.state === "badKey") {
      notify({ title: "DeepSeek", body: tr("DeepSeek API key was rejected.") });
      task.notify();
      return;
    }
    if (result?.state === "node") {
      notify({ title: "DeepSeek", body: tr("Check Node.js to load DeepSeek models.") });
      task.notify();
      return;
    }
    if (result?.state !== "ok" || !Array.isArray(result.models)) {
      notify({ title: "DeepSeek", body: tr("Could not load models from DeepSeek API.") });
      task.notify();
      return;
    }
    const entries = new Map();
    for (const row of result.models) {
      const apiId = typeof row?.id === "string" ? row.id.trim().toLowerCase() : "";
      if (!apiId || apiId.length > 64 || !apiIdPattern.test(apiId)) continue;
      const rawName = typeof row?.name === "string" ? row.name.trim() : "";
      const name = rawName && versionPattern.test(rawName) ? rawName : undefined;
      const contextWindow = Number.isSafeInteger(row?.contextWindow) && row.contextWindow > 0 ? row.contextWindow : undefined;
      entries.set(apiId, { id: apiId, ...(name ? { name } : {}), ...(contextWindow ? { contextWindow } : {}) });
    }
    if (entries.size) {
      setShared(key, [...entries.values()]);
      notify({ title: "DeepSeek", body: tr("Models loaded") + " · " + entries.size });
    } else {
      notify({ title: "DeepSeek", body: tr("No models returned by DeepSeek API.") });
    }
    task.notify();
  });
}
