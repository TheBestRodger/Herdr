import { appHome, exec, window } from "herdr";
import { localPath } from "./projects.js";

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SESSION_GRACE_MS = 60_000;

export async function runNodeHelper(subArgs, { timeout = 6000 } = {}) {
  const homeDir = appHome();
  if (!homeDir) return null;
  const args = [homeDir + "/mods/herdr-ru-en/node-helper.cjs", ...subArgs];
  const options = { timeout };
  let response;
  try {
    response = await exec("node", args, options);
  } catch (error) {
    if (error?.code !== "ENOENT" && !/ENOENT|cannot start node\b|program not found|os error 2\b/i.test(String(error))) {
      return null;
    }
    if (window()?.platform === "windows") {
      response = await exec("fnm", ["exec", "--using=default", "node", ...args], options).catch(() => null);
    }
  }
  if (!response || response.code !== 0 || !response.stdout) return null;
  try { return JSON.parse(response.stdout); }
  catch { return null; }
}

export async function fetchSubagents() {
  const data = await runNodeHelper(["subagents"], { timeout: 6000 });
  if (!data || typeof data !== "object") return null;
  return {
    codex: {
      roots: Array.isArray(data.codex?.roots) ? data.codex.roots : [],
      subagents: Array.isArray(data.codex?.subagents) ? data.codex.subagents : [],
    },
    agy: {
      roots: Array.isArray(data.agy?.roots) ? data.agy.roots : [],
      subagents: Array.isArray(data.agy?.subagents) ? data.agy.subagents : [],
    },
  };
}

export async function fetchSubagentLog(client, id) {
  if ((client !== "codex" && client !== "agy") || !UUID.test(id || "")) {
    return { ok: false, status: "unknown", text: "" };
  }
  const data = await runNodeHelper(["subagent-log", client, id], { timeout: 8000 });
  if (!data || typeof data !== "object") return { ok: false, status: "unknown", text: "" };
  return {
    ok: Boolean(data.ok),
    status: typeof data.status === "string" ? data.status : "unknown",
    text: typeof data.text === "string" ? data.text : "",
  };
}

export function terminalClient(report, term) {
  const addr = report?.address ?? term?.address ?? "";
  if (!addr || addr.includes("/")) return null;
  const app = (term?.report?.app ?? report?.app ?? "").toLowerCase();
  const key = (term?.program?.key ?? report?.program?.key ?? "").toLowerCase();
  if (app === "codex" || key === "codex") return "codex";
  if (app === "antigravity" || app === "agy" || key === "antigravity" || key === "agy") return "agy";
  return null;
}

export function hasImplicitCandidates(reports, allTerminals) {
  const byAddr = new Map((allTerminals ?? []).map(t => [t.address, t]));
  return (reports ?? []).some(report => {
    const term = byAddr.get(report.address);
    if (term && term.state && term.state !== "live") return false;
    return terminalClient(report, term) !== null;
  });
}

function argvText(argv) {
  return Array.isArray(argv) ? argv.join(" ") : "";
}

function extractArgvReceipt(argv) {
  const text = argvText(argv);
  const match = /(herdr-ctx-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)?)/.exec(text);
  return match ? match[1] : null;
}

function extractAgyConversationId(argv) {
  if (!Array.isArray(argv)) return null;
  for (let i = 0; i < argv.length - 1; i++) {
    if (argv[i] === "--conversation" && UUID.test(argv[i + 1] || "")) return argv[i + 1];
  }
  const match = /--conversation[\s'"]+([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})/i.exec(argvText(argv));
  return match ? match[1] : null;
}

function normalizeCodexTitle(title) {
  if (typeof title !== "string") return "";
  let cleaned = title.replace(/^[\u2800-\u28ff\s]+/, "").trim();
  const pipe = cleaned.lastIndexOf(" | ");
  if (pipe > 0) cleaned = cleaned.slice(0, pipe).trim();
  return cleaned.toLowerCase();
}

function normalizeAgyTitle(title) {
  if (typeof title !== "string") return "";
  return title.replace(/^Antigravity CLI\s*·\s*/i, "").trim().toLowerCase();
}

function scoreCodexMatch(report, term, root) {
  const termReceipt = extractArgvReceipt(term?.argv) || extractArgvReceipt(term?.foreground?.argv);
  if (termReceipt && root.receipt && termReceipt === root.receipt) return 1000;

  const termCwd = localPath(term?.foreground?.cwd || term?.cwd || "");
  const rootCwd = localPath(root.cwd || "");
  const sameCwd = Boolean(termCwd && rootCwd && termCwd === rootCwd);

  const termTitle = normalizeCodexTitle(term?.title || report?.title || "");
  const rootName = (root.name || "").trim().toLowerCase();
  if (termTitle && rootName && termTitle === rootName) {
    if (sameCwd) return 500;
    if (rootName.length >= 4) return 350;
  }

  if (!sameCwd) return 0;
  let score = 100;
  const termCreated = Number(term?.created_ms) || 0;
  const rootCreated = Number(root.createdAt) || 0;
  if (termCreated > 0 && rootCreated > 0) {
    const delta = Math.abs(rootCreated - termCreated);
    if (rootCreated >= termCreated - 5000 && delta <= 120_000) score += 40 - Math.min(30, Math.floor(delta / 4000));
    else if (delta <= 600_000) score += 10;
  }
  return score;
}

function scoreAgyMatch(report, term, root) {
  const explicitId = extractAgyConversationId(term?.argv) || extractAgyConversationId(term?.foreground?.argv);
  if (explicitId && explicitId.toLowerCase() === root.id.toLowerCase()) return 1000;

  const termCwd = localPath(term?.foreground?.cwd || term?.cwd || "");
  const rootCwd = localPath(root.cwd || "");
  const sameCwd = Boolean(termCwd && rootCwd && termCwd === rootCwd);

  const termTitle = normalizeAgyTitle(term?.report?.title || term?.title || report?.title || "");
  const rootTitle = (root.title || "").trim().toLowerCase();
  if (termTitle && rootTitle && termTitle === rootTitle) {
    if (sameCwd) return 500;
    if (rootTitle.length >= 4) return 350;
  }

  if (!sameCwd) return 0;
  const termCreated = Number(term?.created_ms) || 0;
  const rootUpdated = Number(root.updatedAt) || 0;
  if (root.status === "idle" && termCreated > 0 && rootUpdated > 0 && rootUpdated < termCreated - SESSION_GRACE_MS) {
    return 0;
  }
  let score = 100;
  if (report?.status === "working" && root.status === "working") score += 30;
  return score;
}

function matchClientRoots(entries, roots, scoreFn) {
  const candidates = [];
  for (const entry of entries) {
    for (const root of roots) {
      const score = scoreFn(entry.report, entry.term, root);
      if (score > 0) candidates.push({ entry, root, score });
    }
  }
  candidates.sort((a, b) =>
    b.score - a.score
    || (b.root.updatedAt || 0) - (a.root.updatedAt || 0)
    || a.entry.report.address.localeCompare(b.entry.report.address)
    || a.root.id.localeCompare(b.root.id),
  );
  const usedTerms = new Set();
  const usedRoots = new Set();
  const matches = [];
  for (const item of candidates) {
    const addr = item.entry.report.address;
    if (usedTerms.has(addr) || usedRoots.has(item.root.id)) continue;
    usedTerms.add(addr);
    usedRoots.add(item.root.id);
    matches.push({ ...item.entry, root: item.root });
  }
  return matches;
}

function collectDescendants(client, rootId, byParent, termCreated) {
  const keepCache = new Map();
  const shouldKeep = (node, seen = new Set()) => {
    if (keepCache.has(node.id)) return keepCache.get(node.id);
    if (seen.has(node.id)) return false;
    const nextSeen = new Set(seen);
    nextSeen.add(node.id);
    const kids = byParent.get(node.id) ?? [];
    const childKept = kids.some(child => shouldKeep(child, nextSeen));
    let keep = true;
    if (client === "agy" && node.status === "idle" && !childKept) {
      if (termCreated > 0 && node.updatedAt > 0 && node.updatedAt < termCreated - SESSION_GRACE_MS) {
        keep = false;
      }
    }
    keepCache.set(node.id, keep);
    return keep;
  };

  const result = [];
  const visited = new Set([rootId]);
  const visit = parentId => {
    const kids = byParent.get(parentId) ?? [];
    for (const kid of kids) {
      if (visited.has(kid.id) || !shouldKeep(kid)) continue;
      visited.add(kid.id);
      result.push(kid);
      visit(kid.id);
    }
  };
  visit(rootId);
  return result;
}

export function attachImplicitSubagents(reports, allTerminals, snapshot) {
  if (!snapshot || !reports?.length) return [];
  const byAddr = new Map((allTerminals ?? []).map(t => [t.address, t]));
  const byClient = { codex: [], agy: [] };
  for (const report of reports) {
    const term = byAddr.get(report.address);
    if (term && term.state && term.state !== "live") continue;
    const client = terminalClient(report, term);
    if (client) byClient[client].push({ report, term });
  }

  const virtualTerminals = [];
  for (const client of ["codex", "agy"]) {
    const entries = byClient[client];
    const group = snapshot[client];
    if (!entries.length || !group?.roots?.length || !group?.subagents?.length) continue;

    const byParent = new Map();
    for (const sub of group.subagents) {
      if (!sub?.id || !sub?.parentId) continue;
      let bucket = byParent.get(sub.parentId);
      if (!bucket) { bucket = []; byParent.set(sub.parentId, bucket); }
      bucket.push(sub);
    }

    const scoreFn = client === "codex" ? scoreCodexMatch : scoreAgyMatch;
    const matches = matchClientRoots(entries, group.roots, scoreFn);
    for (const { report, term, root } of matches) {
      const descendants = collectDescendants(client, root.id, byParent, Number(term?.created_ms) || 0);
      const program = report.program ?? term?.program ?? {
        key: client === "codex" ? "codex" : "antigravity",
        name: client === "codex" ? "Codex" : "Antigravity",
        agent: true,
      };
      for (const sub of descendants) {
        virtualTerminals.push({
          address: `implicit:${client}:${sub.id}`,
          parent: sub.parentId === root.id ? report.address : `implicit:${client}:${sub.parentId}`,
          state: "live",
          status: sub.status || "working",
          name: sub.name || sub.id.slice(-8),
          program,
          implicit: {
            client,
            id: sub.id,
            parentTerminal: report.address,
            parentPane: report.pane ?? null,
            role: sub.role || "",
            agentPath: sub.agentPath || "",
            title: sub.title || "",
            updatedAt: sub.updatedAt || 0,
          },
        });
      }
    }
  }
  return virtualTerminals;
}
