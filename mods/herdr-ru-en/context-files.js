import { appHome, setShared, shared, spaces, terminals, window } from "herdr";
import { tr } from "./language.js";
import { activeSpace, isHomeSession, sshAgentAccessGranted, sshProject } from "./projects.js";
import { projectExec, projectRead, sshLocation } from "./ssh.js";

const instructions = `\\( -iname AGENTS.md -o -iname AGENTS.override.md -o -iname SKILL.md \\) \\( -type f -o -type l \\) -print0`;
export const currentFolderInstructions = "find . -maxdepth 1 " + instructions;
const walkInstructions = `find . \\( -type d \\( -name .git -o -name node_modules -o -name .venv \\) -prune \\) -o ` + instructions;
const profileInstructions = `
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
  if [ "$#" -gt 0 ]; then find -L "$@" -maxdepth 3 -type f -iname SKILL.md -print0; fi`;
const parentInstructions = `
  dir=$PWD
  if command -v cygpath >/dev/null 2>&1; then dir=$(cygpath -am "$dir") || exit 1; fi
  while [ "$dir" != "\${dir%/*}" ]; do
    dir=\${dir%/*}
    case "$dir" in ""|?:) break;; esac
    if [ -r "$dir" ]; then
      find "$dir" -maxdepth 1 \\( -iname AGENTS.md -o -iname AGENTS.override.md \\) \\( -type f -o -type l \\) -print0
    fi
    for sub in .agents/skills .codex/skills .claude/skills .agent/skills; do
      if [ -d "$dir/$sub" ]; then find "$dir/$sub" -maxdepth 3 -type f -iname SKILL.md -print0; fi
    done
  done`;

async function instructionPaths(project, source, folder) {
  const personal = source === "user" || source === "server";
  const cwd = personal ? undefined : folder ?? project.folder;
  const root = cwd && /^(?:[a-z]:)?[/\\]+$/i.test(cwd);
  const script = personal ? profileInstructions : source === "parents" ? parentInstructions : root ? currentFolderInstructions : walkInstructions;
  const remote = project.target && source !== "user";
  const result = remote
    ? await projectExec("sh", ["-c", script], { cwd, on: sshLocation(project.target) })
    : await projectExec("git", ["-c", 'alias.herdr-context=!f() { cd "./$GIT_PREFIX" || exit 1\n' + script + "\n}; f", "herdr-context"],
        { cwd, on: project.machine });
  const records = result.stdout.split("\0"), truncated = records.pop() !== "";
  const paths = [...new Set(records.filter(Boolean))].sort();
  const warning = result.code !== 0 || truncated
    ? result.stderr.trim() || tr("Could not list instruction files.") : "";
  if (warning && !paths.length) throw new Error(warning);
  return { paths, warning };
}

export const roleSkills = {
  orchestration: "herdr-orchestration", implement: "herdr-developer",
  review: "herdr-reviewer", test: "herdr-tester",
};
export const bundledFile = name => ({ source: "herdr", path: name + "/SKILL.md" });
export const bundledPath = path => appHome() + "/mods/herdr-ru-en/skills/" + path;
const ruleDefinitions = [
  { file: bundledFile("software-engineering"), label: "Engineering and self-review" },
  { file: bundledFile("python-anti-patterns"), label: "Python checks" },
];
export const developmentRules = ruleDefinitions.map(rule => rule.file);
export const developmentRule = file => file?.source === "herdr" && ruleDefinitions.find(rule => rule.file.path === file.path);
const windowsPath = path => /^(?:[a-z]:[/\\]|\\\\)/i.test(path);
const pathKey = path => windowsPath(path) ? path.replaceAll("\\", "/").toLowerCase() : path;
export const fileKey = file => JSON.stringify([file.source, pathKey(file.path)]);
export const uniqueFiles = files => [...new Map(files.map(file => [fileKey(file), file])).values()];

// The same built-in skill can also be selected from a checkout or a personal directory.
const roleNames = new Set(Object.values(roleSkills));
export function isRoleSkill(file) {
  if (file.source === "herdr") return !developmentRule(file);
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
  if (project.target && !sshAgentAccessGranted(sshProject(space))) throw new Error(tr("Allow agent SSH access in this project."));
}

export function instructionFile(path) {
  return typeof path === "string" && !path.includes("\0") && /(?:^|[/\\])(?:AGENTS(?:\.override)?|SKILL)\.md$/i.test(path);
}

export const absolutePath = path => typeof path === "string" && (path.startsWith("/") || windowsPath(path));

export function projectFileAtPath(project, path) {
  const windows = windowsPath(project.folder);
  const normalize = value => windows ? value.replaceAll("\\", "/").toLowerCase() : value;
  const root = normalize(project.folder).replace(/\/+$/, "") + "/";
  if (!normalize(path).startsWith(root) || normalize(path).split("/").includes("..")) {
    return { source: project.target ? "project" : "user", path };
  }
  const relative = path.slice(root.length);
  return { source: "project", path: windows ? relative.replaceAll("\\", "/") : relative };
}

export async function serverFileAtPath(project, path) {
  if (!path.startsWith("~/")) return projectFileAtPath(project, path);
  // Resolve ~ on the server once. Keep the resulting absolute path for both
  // future SSH reads and instructions sent to a workstation CLI.
  const on = project.target ? sshLocation(project.target) : project.machine;
  const result = await projectExec("sh", ["-c", 'printf "%s\\0" "$HOME"'], { on });
  const home = result.stdout.split("\0")[0];
  if (result.code !== 0 || !home.startsWith("/")) throw new Error(result.stderr.trim() || tr("Cannot list this folder"));
  return projectFileAtPath(project, inFolder(home, path.slice(2)));
}

// Rule defaults and project exceptions live separately from the ordered list of
// files. Editing that list must never turn inherited defaults into fixed choices.
const ruleKey = (project, agent, rule) =>
  (project ? projectKey(project) : "herdr-customs.ru-en.context.defaults") + "." + agent + "." + rule.path;

export function defaultRule(agent, rule) {
  return shared(ruleKey(null, agent, rule)) === true;
}

export function setDefaultRule(project, agent, rule, enabled) {
  if (!developmentRule(rule)) return;
  setShared(ruleKey(null, agent, rule), enabled);
  setShared(ruleKey(project, agent, rule), null);
}

function validFile(file) {
  if (!instructionFile(file?.path)) return false;
  if (file.source === "herdr") return Object.values(roleSkills).some(name => file.path === bundledFile(name).path);
  if (file.source === "user") return absolutePath(file.path);
  return file.source === "project" && (absolutePath(file.path) || !file.path.split(/[/\\]/).includes(".."));
}

function explicitFiles(project, agent) {
  const files = shared(projectKey(project) + "." + agent);
  return Array.isArray(files) ? uniqueFiles(files.filter(validFile)) : [];
}

export function selectedFiles(project, agent) {
  const rules = developmentRules.filter(rule => {
    const choice = shared(ruleKey(project, agent, rule));
    return typeof choice === "boolean" ? choice : defaultRule(agent, rule);
  });
  return [...rules, ...explicitFiles(project, agent)];
}

export function selectFile(project, agent, file, enabled) {
  if (developmentRule(file)) {
    setShared(ruleKey(project, agent, file), enabled === defaultRule(agent, file) ? null : enabled);
    return;
  }
  if (!validFile(file)) return;
  const key = fileKey(file), current = explicitFiles(project, agent);
  const includes = current.some(item => fileKey(item) === key);
  if (enabled === includes) return;
  setShared(projectKey(project) + "." + agent,
    enabled ? [...current, file] : current.filter(item => fileKey(item) !== key));
}

// Search folders are shared by the project's clients. Only explicitly checked
// files enter a client's selection, even after a refresh or folder removal.
function validFolder(project, folder) {
  if (!absolutePath(folder) || folder.includes("\0") || (project.target && !folder.startsWith("/"))) return false;
  const path = pathKey(folder);
  return !/^(?:[a-z]:)?\/*$/i.test(path) && !path.split("/").some(part => part === ".." || part === ".");
}

export function searchFolders(project) {
  const saved = shared(projectKey(project) + ".folders");
  return Array.isArray(saved) ? saved.filter(folder => validFolder(project, folder)) : [];
}

export function setSearchFolder(project, folder, enabled) {
  if (!validFolder(project, folder)) throw new Error(tr("Choose a folder below the filesystem root."));
  const key = pathKey(folder).replace(/\/+$/, "");
  const current = searchFolders(project);
  const other = current.filter(item => pathKey(item).replace(/\/+$/, "") !== key);
  if (enabled === (current.length !== other.length)) return;
  setShared(projectKey(project) + ".folders", enabled ? [folder, ...other] : other);
}

function inFolder(folder, relative) {
  if (windowsPath(folder) && folder.includes("\\")) {
    return folder.replace(/[/\\]+$/, "") + "\\" + relative.replaceAll("/", "\\");
  }
  return folder.replace(/\/+$/, "") + "/" + relative;
}

export async function discoverFiles(project, source, folder, onWarning) {
  if (source === "herdr") return [...developmentRules, ...Object.values(roleSkills).map(bundledFile)];
  if (source === "server" && !project.target) return [];
  if (source === "folder" && !validFolder(project, folder)) return [];
  const { paths, warning } = await instructionPaths(project, source, folder);
  if (warning) onWarning?.(warning);
  return uniqueFiles(paths.map(path => {
    if (source === "project") return { source, path: path.replace(/^\.\//, "") };
    if (source === "user" && project.target) return { source, path };
    if (source === "folder") path = inFolder(folder, path.replace(/^\.\//, ""));
    return projectFileAtPath(project, path);
  }).filter(validFile));
}

export function contextPath(project, file) {
  return file.source === "project" && !absolutePath(file.path) ? inFolder(project.folder, file.path) : file.path;
}

function location(project, file) {
  if (file.source === "herdr") return { path: bundledPath(file.path), on: null };
  if (file.source === "user") return { path: file.path, on: project.machine };
  const on = project.target ? sshLocation(project.target) : project.machine;
  return { path: contextPath(project, file), on };
}

export async function readContextFile(project, file) {
  const { path, on } = location(project, file);
  try {
    const text = await projectRead(path, { on });
    if (developmentRule(file) && !text?.trim()) throw new Error(tr("Run the layout installer to restore these skills."));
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
    if (file.source === "herdr" && (project.machine || developmentRule(file))) throw error;
    const { path, on } = location(project, file);
    const largeFile = 'test -f "$1" && test -r "$1" && size=$(wc -c < "$1") && test "$size" -gt 1048576';
    const stat = await (project.target && file.source === "project"
      ? projectExec("sh", ["-c", largeFile, "sh", path], { on })
      : projectExec("git", ["-c", "alias.herdr-large-file=!f() { " + largeFile + "; }; f", "herdr-large-file", path], { on }))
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
  // Windows does not multiplex SSH connections. Keep large skill selections
  // from opening dozens of sessions at the same time.
  const texts = [], batchSize = project.target ? 4 : files.length;
  for (let i = 0; i < files.length; i += batchSize) {
    texts.push(...await Promise.all(files.slice(i, i + batchSize).map(file => attachmentText(project, file))));
  }
  // In lead mode the coordinator can forward literal paths to the helpers.
  // Private helper documents must stay out of the coordinator's prompt. A
  // remote helper needs the public bundled rules inline to use them at all.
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
    if (text !== null && (!inline || inline.has(key) || where === "Herdr workstation")) {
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
    "on the indicated machine. Resolve relative references from the source file's directory." +
    (files.some(file => file.location === "SSH project")
      ? " Access SSH project files and their skill resources via SSH on the specified server, even for paths outside the project. " +
        "Keep the original project directory for project work." : "") + "\n" + JSON.stringify(files);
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
