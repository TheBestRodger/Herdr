import { appHome, setShared, shared, spaces, terminals, window } from "herdr";
import { tr } from "./language.js";
import { activeSpace, isHomeSession, sshProject } from "./projects.js";
import { projectExec, projectRead, sshLocation } from "./ssh.js";

export const roleSkills = {
  orchestration: "herdr-orchestration", implement: "herdr-developer",
  review: "herdr-reviewer", test: "herdr-tester",
};
export const bundledFile = name => ({ source: "herdr", path: name + "/SKILL.md" });
export const bundledPath = path => appHome() + "/mods/herdr-ru-en/skills/" + path;
export const fileKey = file => JSON.stringify([file.source, file.path]);
export const uniqueFiles = files => [...new Map(files.map(file => [fileKey(file), file])).values()];

// The same built-in skill can also be selected from a checkout or a personal directory.
const roleNames = new Set(Object.values(roleSkills));
export function isRoleSkill(file) {
  if (file.source === "herdr") return true;
  const parts = file.path.toLowerCase().split(/[/\\]+/).filter(part => part && part !== ".");
  return parts.at(-1) === "skill.md" && roleNames.has(parts.at(-2));
}

function declaresRoleSkill(file, text) {
  if (!text || !/(?:^|[/\\])SKILL\.md$/i.test(file.path)) return false;
  // A copy in a renamed directory can still declare a Herdr role in its front matter.
  const header = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  const name = header && /^name:[ \t]*["']?([\w-]+)["']?[ \t]*(?:#.*)?$/mi.exec(header[1]);
  return Boolean(name && roleNames.has(name[1].toLowerCase()));
}

export function contextProject(space = activeSpace(), folder = space?.folder) {
  const ssh = sshProject(space);
  folder = ssh?.folder ?? folder;
  if (!folder || (!ssh && space && isHomeSession(space))) return null;
  return { folder, target: ssh?.target ?? null, machine: space?.machine ?? null };
}

export function projectKey({ folder, target, machine }) {
  const path = !target && !machine && window()?.platform === "windows"
    ? folder.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase() : folder;
  return "herdr-customs.ru-en.context." + JSON.stringify([machine ?? null, target ?? null, path]);
}

export function checkLaunchProject(project, spaceId) {
  if (!spaceId) return;
  const space = spaces().find(entry => entry.id === spaceId);
  const current = space && contextProject(space);
  if (!current || projectKey(current) !== projectKey(project)) throw new Error(tr("The project is no longer open."));
  if (project.target && !sshProject(space)?.allowAgentSsh) throw new Error(tr("Allow agent SSH access in this project."));
}

export function instructionFile(path) {
  return typeof path === "string" && !path.includes("\0") && /(?:^|[/\\])(?:AGENTS(?:\.override)?|SKILL)\.md$/i.test(path);
}

export const absolutePath = path => /^(?:\/|[a-z]:[/\\]|\\\\)/i.test(path);

export function projectFileAtPath(project, path) {
  const windows = /^(?:[a-z]:[/\\]|\\\\)/i.test(project.folder);
  const normalize = value => windows ? value.replaceAll("\\", "/").toLowerCase() : value;
  const root = normalize(project.folder).replace(/\/+$/, "") + "/";
  if (!normalize(path).startsWith(root) || normalize(path).split("/").includes("..")) {
    return { source: project.target ? "project" : "user", path };
  }
  const relative = path.slice(root.length);
  return { source: "project", path: windows ? relative.replaceAll("\\", "/") : relative };
}

function validFile(file) {
  if (!instructionFile(file?.path)) return false;
  if (file.source === "herdr") return Object.values(roleSkills).some(name => file.path === bundledFile(name).path);
  if (file.source === "user") return absolutePath(file.path);
  return file.source === "project" && (absolutePath(file.path) || !file.path.split(/[/\\]/).includes(".."));
}

export function selectedFiles(project, agent) {
  const files = shared(projectKey(project) + "." + agent);
  return Array.isArray(files) ? uniqueFiles(files.filter(validFile)) : [];
}

export function selectFile(project, agent, file, enabled) {
  if (!validFile(file)) return;
  const key = fileKey(file), current = selectedFiles(project, agent);
  const includes = current.some(item => fileKey(item) === key);
  if (enabled === includes) return;
  setShared(projectKey(project) + "." + agent,
    enabled ? [...current, file] : current.filter(item => fileKey(item) !== key));
}

// Git supplies a POSIX shell and find on Windows as well as in ordinary non-repository folders.
// The alias starts at the repo root, so restore the selected directory before walking it.
const scanProject = `!f() {
  cd "./$GIT_PREFIX" || exit 1
  find . \\( -type d \\( -name .git -o -name node_modules -o -name .venv \\) -prune \\) -o \\
    \\( -iname AGENTS.md -o -iname AGENTS.override.md -o -iname SKILL.md \\) \\( -type f -o -type l \\) -print0
}; f`;

const scanUser = `!f() {
  base=$HOME
  codex=$CODEX_HOME
  if [ -z "$codex" ]; then codex=$base/.codex; fi
  if command -v cygpath >/dev/null 2>&1; then
    base=$(cygpath -am "$base") && codex=$(cygpath -am "$codex") || exit 1
  fi
  for path in "$base/AGENTS.md" "$base/.agents/AGENTS.md" "$codex/AGENTS.md" "$codex/AGENTS.override.md"; do
    if [ -f "$path" ]; then printf '%s\\0' "$path"; fi
  done
  set --
  for dir in "$base/.agents/skills" "$codex/skills" "$base/.claude/skills" "$base/.gemini/antigravity/skills" \\
      "$codex"/plugins/cache/*/*/*/skills "$base"/.claude/plugins/cache/*/*/*/skills; do
    if [ -d "$dir" ]; then set -- "$@" "$dir"; fi
  done
  if [ "$#" -gt 0 ]; then find -L "$@" -maxdepth 3 -type f -iname SKILL.md -print0; fi
}; f`;

export async function discoverFiles(project, source) {
  if (source === "herdr") return Object.values(roleSkills).map(bundledFile);
  const repo = source === "project";
  const on = repo && project.target ? sshLocation(project.target) : project.machine;
  const result = await projectExec("git", ["-c", "alias.herdr-context=" + (repo ? scanProject : scanUser), "herdr-context"],
    { cwd: repo ? project.folder : undefined, on });
  if (result.code !== 0) throw new Error(result.stderr.trim() || tr("Could not list instruction files."));
  const paths = result.stdout.split("\0").filter(Boolean).map(path => repo ? path.replace(/^\.\//, "") : path);
  return [...new Set(paths)].sort().map(path => ({ source, path })).filter(validFile);
}

function location(project, file) {
  if (file.source === "herdr") return { path: bundledPath(file.path), on: null };
  if (file.source === "user") return { path: file.path, on: project.machine };
  const on = project.target ? sshLocation(project.target) : project.machine;
  if (absolutePath(file.path)) return { path: file.path, on };
  const windowsPath = /^(?:[a-z]:[/\\]|\\\\)/i.test(project.folder);
  const separator = project.folder.endsWith("/") || (windowsPath && project.folder.endsWith("\\")) ? "" : "/";
  return { path: project.folder + separator + file.path, on };
}

export async function readContextFile(project, file) {
  const { path, on } = location(project, file);
  try {
    const text = await projectRead(path, { on });
    if (typeof text === "string") return text;
  } catch (error) {
    throw new Error(tr("Cannot read instruction file") + " · " + path + "\n" + (error.message || String(error)));
  }
  throw new Error(tr("Cannot read instruction file") + " · " + path);
}

// Snapshot the choices before doing any I/O. Review rounds sharing a client or file share a single copy.
export function contextSelection(project, agentIds) {
  return Object.fromEntries([...new Set(agentIds.filter(Boolean))].map(id => [id, selectedFiles(project, id)]));
}

export async function attachmentText(project, file) {
  try {
    return await readContextFile(project, file);
  } catch (error) {
    // The host text reader stops at 1 MiB. A readable larger file can still be
    // attached by its path if the agent has access to that filesystem.
    if (file.source === "herdr" && project.machine) throw error;
    const { path, on } = location(project, file);
    const largeFile = '!f() { test -f "$1" && test -r "$1" && size=$(wc -c < "$1") && test "$size" -gt 1048576; }; f';
    const stat = await projectExec("git", ["-c", "alias.herdr-large-file=" + largeFile, "herdr-large-file", path], { on })
      .catch(() => null);
    if (stat?.code === 0) return null;
    throw error;
  }
}

export async function resolveContext(project, selection) {
  return (await resolveSelection(project, selection)).context;
}

export async function resolveSelection(project, chosen, { team = false, lead } = {}) {
  // Take one read per file, including shared files. Keep the saved selection intact
  // for ordinary launches and record only the files actually assigned to the team.
  const files = uniqueFiles(Object.values(chosen).flat()).filter(file => !team || !isRoleSkill(file));
  const texts = await Promise.all(files.map(file => attachmentText(project, file)));
  // In lead mode the coordinator can forward literal paths to the helpers.
  // Only its own documents may be serialized into the coordinator's prompt.
  const inline = lead ? new Set((chosen[lead] ?? []).map(fileKey)) : null;
  const documents = [], indexes = new Map();
  // Keep the initial CLI argument small enough for Windows. Larger files stay accessible
  // by their original paths. A Herdr machine cannot open this workstation's bundled skills.
  let remaining = 8000;
  for (const [index, file] of files.entries()) {
    const text = texts[index], key = fileKey(file);
    if (team && declaresRoleSkill(file, text)) continue;
    const { path } = location(project, file);
    const where = file.source === "herdr" && project.machine ? "Herdr workstation"
      : file.source === "project" && project.target ? "SSH project" : "agent machine";
    const entry = { path, location: where };
    if (text !== null && (!inline || inline.has(key))) {
      const cost = JSON.stringify(text).length;
      if (cost <= remaining || where === "Herdr workstation") {
        entry.text = text;
        remaining -= cost;
      }
    }
    indexes.set(key, documents.length);
    documents.push(entry);
  }
  const selection = {}, byAgent = {};
  for (const [id, entries] of Object.entries(chosen)) {
    const selected = entries.filter(file => indexes.has(fileKey(file)));
    selection[id] = selected;
    if (selected.length) byAgent[id] = selected.map(file => indexes.get(fileKey(file)));
  }
  return { selection, context: documents.length ? { files: documents, byAgent } : null };
}

export function contextPrompt(files) {
  return "Apply the user's selected instruction files. For entries without text, read the full file at its literal path " +
    "on the indicated machine. Resolve relative references from the source file's directory.\n" + JSON.stringify(files);
}

// tab.new does not return the new terminal ID. Carry a receipt in its actual launch argv
// (the payload filename on Windows), so simultaneous tabs can be identified after a restart.
export function newContextRun() {
  return "herdr-ctx-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

export function terminalReceipt(terminal) {
  const argv = terminal?.argv;
  if (!Array.isArray(argv)) return null;
  const tag = /\b(herdr-ctx-[a-z0-9]+-[a-z0-9]+)\.(agent|lead|test|review-[0-9]+)\b/;
  const command = argv.join(" ");
  let match = tag.exec(command);
  if (!match) {
    const data = /-LaunchData['"\s]+([A-Za-z0-9+/]+=*)/i.exec(command);
    if (data) { try { match = tag.exec(atob(data[1])); } catch {} }
  }
  return match && { id: match[1], role: match[2] };
}

export const chatKey = terminal => JSON.stringify([terminal.address, terminal.created_ms ?? null]);

function handoffs(project, agent) {
  const value = shared(projectKey(project) + ".handoffs." + agent);
  return Array.isArray(value) ? value.filter(entry => Array.isArray(entry?.rows)) : [];
}

export function recordContext(project, agent, rows, id = null) {
  let earlier = handoffs(project, agent);
  if (rows[0]?.role === "Added to chat") {
    const previous = earlier.find(entry => entry.id === id)?.rows[0]?.files ?? [];
    rows = [{ ...rows[0], files: uniqueFiles([...previous, ...rows[0].files]) }];
  }
  earlier = earlier.filter(entry => entry.id !== id);
  if (earlier.length >= 24) {
    const live = new Set(terminals().filter(terminal => terminal.state === "live")
      .flatMap(terminal => [chatKey(terminal), terminalReceipt(terminal)?.id]));
    earlier = earlier.filter((entry, index) => index < 23 || live.has(entry.id));
  }
  setShared(projectKey(project) + ".handoffs." + agent, [{ id, rows }, ...earlier]);
}

export function contextHistory(project, agent, chat) {
  const entries = handoffs(project, agent);
  if (!chat) return entries[0]?.rows ?? [];
  const { receipt } = chat;
  const launch = receipt && entries.find(entry => entry.id === receipt.id);
  const rows = launch?.rows.filter(row => row.stage === receipt.role) ?? [];
  return rows.concat(entries.find(entry => entry.id === chat.key)?.rows ?? []);
}
