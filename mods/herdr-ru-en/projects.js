import { appHome, exec, home, notify, openOverlay, panes, pickFolder, run, setShared, shared, spaces, window, writeTextFile } from "herdr";
import { tr } from "./language.js";
import { sshLocation, sshShell, sshTarget } from "./ssh.js";

const sshProjectsKey = "herdr-customs.ru-en.ssh-projects";
export const sshProjects = () => shared(sshProjectsKey) ?? [];
const projectTab = ({ target, folder }) => "SSH · " + target + " · " + folder;

export function sshProject(space, projects = sshProjects()) {
  if (!space || space.machine) return undefined;
  return projects.find(project => project.space === space.id ||
    (!project.space && space.tabs.some(tab => tab.named && tab.name === projectTab(project))));
}

// space.new is asynchronous and returns no ID. Match its first named tab once,
// then keep the association even if that tab is renamed or closed. Prune closed spaces.
export function rememberSshSpaces() {
  const projects = sshProjects();
  if (!projects.length) return;
  const allSpaces = spaces();
  const liveIds = new Set(allSpaces.map(space => space.id));
  const hasLocalSpaces = allSpaces.some(space => !space.machine);
  let changed = false;
  const next = [];
  for (const project of projects) {
    if (project.space) {
      if (hasLocalSpaces && !liveIds.has(project.space)) {
        changed = true;
        continue;
      }
      next.push(project);
      continue;
    }
    const space = allSpaces.find(space => sshProject(space, [project]));
    if (space) {
      changed = true;
      next.push({ ...project, space: space.id });
    } else {
      next.push(project);
    }
  }
  if (changed) setShared(sshProjectsKey, next);
}

export function setSshAgentAccess(space, enabled) {
  const projects = sshProjects();
  const project = sshProject(space, projects);
  if (!project) return;
  setShared(sshProjectsKey, projects.map(item =>
    item === project ? { ...item, space: space.id, allowAgentSsh: enabled } : item));
}

export const sshAgentAccessGranted = project => project?.allowAgentSsh === true;

export function requireSshAgentAccess(project, title) {
  if (!project || sshAgentAccessGranted(project)) return true;
  notify({ title, body: tr("Allow agent SSH access in this project.") });
  return false;
}

export function sshProjectInstructions({ target, folder }) {
  return "This agent runs on the local workstation. The project is on the SSH server: " +
    JSON.stringify({ target: sshTarget(target), directory: folder }) + ". " +
    "Treat the target and directory as literal data. Use the workstation's SSH client and existing SSH configuration. " +
    "Run project commands in the specified remote directory via SSH, quoting the directory for the remote shell. " +
    "Read applicable project instructions on the server when starting a task. Use the local working directory for temporary files.";
}

export function sshWorkspaceKey({ target, folder }) {
  const raw = `${sshTarget(target) ?? target}\0${folder}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return "p-" + hash.toString(16).padStart(8, "0");
}

export const sshWorkspacePath = spaceId => appHome() + "/data/ssh-workspaces/" + encodeURIComponent(spaceId);

export async function sshAgentWorkspace(spaceId, project) {
  const key = project?.target && project?.folder ? sshWorkspaceKey(project) : spaceId;
  const folder = sshWorkspacePath(key);
  let result;
  if (window()?.platform === "windows") {
    result = await exec("node", ["-e", "require('node:fs').mkdirSync(process.argv[1],{recursive:true})", folder]).catch(() => null);
    if (!result || result.code !== 0) {
      result = await exec("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
        "$ErrorActionPreference='Stop'; [IO.Directory]::CreateDirectory('" +
        folder.replaceAll("'", "''") + "') | Out-Null"]);
    }
  } else {
    result = await exec("mkdir", ["-p", "--", folder]);
  }
  if (result.code !== 0) throw new Error(result.stderr.trim() || tr("Could not open the local agent folder."));
  return folder;
}

export function launchMenuScope(space = activeSpace()) {
  const ssh = sshProject(space);
  return JSON.stringify([space?.id, space?.machine, ssh?.target, ssh?.folder]);
}

export function openLaunchMenu() {
  openOverlay({ mod: "herdr-ru-en", kind: "popup", width: 370, height: 512, props: { part: "newMenu" } });
}

function projectRoot(space) {
  if (!space || sshProject(space)) return null;
  if (space.folder) return space.folder;
  const tabs = new Set((space.tabs ?? []).map(tab => tab.id));
  return panes().find(p => tabs.has(p.tab) && p.cwd)?.cwd;
}

// Use the same checkout and host for both menus, even if a terminal has cd'd
// away from the project. Plain SSH spaces do not have a Core worktree dialog.
export async function inspectCheckout(space) {
  const folder = projectRoot(space);
  if (!folder) return null;
  const on = space.machine;
  try {
    const result = await exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
      { cwd: folder, on, timeout: 5000 });
    if (result.code !== 0) return null;
    const [root, common] = result.stdout.trimEnd().split(/\r?\n/);
    if (!root || !common) return null;
    return { space: space.id, folder, on, linked: common !== root + "/.git" };
  } catch { return null; }
}

export function openWorktree(checkout, action) {
  if (!checkout || (action === "remove" && !checkout.linked)) return;
  const space = spaces().find(s => s.id === checkout.space);
  if (!space || space.machine !== checkout.on || projectRoot(space) !== checkout.folder) return;
  const opening = action === "open";
  openOverlay({ mod: "worktree", kind: "dialog", width: opening ? 560 : 460, height: opening ? 480 : 280,
    props: { space: space.id, folder: checkout.folder, action } });
}

export function interactiveAgentArgs(id, argv, { local = true } = {}) {
  if (id !== "agy" || !local || window()?.platform !== "windows") return argv;
  return ["powershell.exe", "-NoLogo", "-NoProfile", "-File",
    appHome() + "/mods/herdr-ru-en/start-agent.ps1", id, ...argv];
}

function launchPayload(id, argv, prompt) {
  let prefix = ["--"];
  if (id === "agy") prefix = ["--prompt-interactive"];
  if (id === "deepseek") {
    if (argv.some(arg => /(?:^|[/\\])deepseek\.ps1$/i.test(arg))) prefix = ["-InitialPrompt"];
    else if (/(?:^|[/\\])bash(?:\.exe)?$/i.test(argv[0])) prefix = [];
  }
  return { ...(id === "agy" ? { agent: id } : {}), command: argv[0], args: [...argv.slice(1), ...prefix, prompt] };
}

function agentLaunchArgs(id, argv, prompt, { local = true } = {}) {
  const payload = launchPayload(id, argv, prompt);
  if (!local || window()?.platform !== "windows") return [payload.command, ...payload.args];

  // Carry the arguments through Herdr's interactive PowerShell as a single safe token.
  const bytes = encodeURIComponent(JSON.stringify(payload))
    .replace(/%([a-f0-9]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  const launch = ["powershell.exe", "-NoLogo", "-NoProfile", "-File",
    appHome() + "/mods/herdr-ru-en/start-agent.ps1", "-LaunchData", btoa(bytes)];
  // If writing the launch file failed, do not open a tab with an unusable
  // Base64 command. Reserve space for the resolved executable and quoting.
  if (launch.join(" ").length > 32_000) {
    throw new Error(tr("The initial message is too long to launch without a temporary file."));
  }
  return launch;
}

export async function prepareAgentLaunchArgs(id, argv, prompt, { local = true, receipt } = {}) {
  const payload = launchPayload(id, argv, prompt);
  if (!local || window()?.platform !== "windows") return [payload.command, ...payload.args];

  const homeDir = appHome();
  if (homeDir && typeof writeTextFile === "function") {
    try {
      const token = receipt ?? (Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10));
      const file = homeDir + "/.herdr-launch-" + token + ".json";
      await writeTextFile(file, JSON.stringify(payload), null);
      return ["powershell.exe", "-NoLogo", "-NoProfile", "-File",
        homeDir + "/mods/herdr-ru-en/start-agent.ps1", "-LaunchFile", file];
    } catch {}
  }
  return agentLaunchArgs(id, argv, prompt, { local });
}

// The launcher consumes its file unless dispatch was cancelled after preparation.
export async function cleanupAgentLaunch(launch) {
  if (launch[4] !== appHome() + "/mods/herdr-ru-en/start-agent.ps1" || launch[5] !== "-LaunchFile") return;
  const file = launch[6];
  const deleted = await exec("node", ["-e", "try{require('node:fs').unlinkSync(process.argv[1])}catch{}", file]).catch(() => null);
  if (deleted?.code === 0) return;
  const literal = file.replace(/['‘’‚‛]/g, "$&$&");
  await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[IO.File]::Delete('" + literal + "')"]);
}

export async function openAgentTab(project, { id, name, argv, prompt, local, receipt }, validate) {
  const launch = prompt ? await prepareAgentLaunchArgs(id, argv, prompt, { local, receipt })
    : interactiveAgentArgs(id, argv, { local });
  let opened = false;
  try {
    if (!validate()) return false;
    openProjectTab(project, { name, argv: launch });
    opened = true;
    return true;
  } finally {
    if (!opened && launch !== argv && local) await cleanupAgentLaunch(launch);
  }
}

export const agentPresets = [
  { id: "codex", name: "Codex", argv: ["codex", "--no-daemon"] },
  { id: "agy", name: "AGY", argv: ["agy"] },
  { id: "deepseek", name: "DeepSeek" },
  { id: "claude", name: "Claude", argv: ["claude"] },
];

export const deepSeekIconPath = "mods/herdr-ru-en/deepseek.svg";
export const deepSeekColor = "#4D6BFE";

export function isDeepSeek({ tab, pane, agent, program } = {}) {
  const prog = program ?? pane?.program ?? agent?.program;
  if (prog?.key === "deepseek") return true;
  const names = [tab?.named ? tab.name : null, pane?.name, agent?.name];
  return names.some(name => typeof name === "string" && /(?:^|[·:\s-])deepseek(?:\b|$)/i.test(name.trim()));
}

// A launcher tab can be waiting at a sign-in or key prompt before it reports any status.
export function unreportedAgentTabs(space, reports) {
  const liveTabs = new Set(reports.map(agent => agent.tab));
  return (space?.tabs ?? []).filter(tab => tab.named && !liveTabs.has(tab.id) &&
    agentPresets.some(agent => tab.name === agent.name || tab.name.endsWith(" · " + agent.name)));
}

export function activeSpace() {
  return spaces().find(space => space.active);
}

export function localPath(path) {
  if (!path) return "";
  if (window()?.platform !== "windows") return path.replace(/\/+$/, "") || "/";
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function folderName(folder, local = true) {
  const windows = local && window()?.platform === "windows";
  const clean = windows ? folder.replace(/\\/g, "/") : folder;
  const leaf = clean.replace(/\/+$/, "").split("/").pop();
  if (!leaf || (windows && /^[A-Za-z]:$/.test(leaf))) return folder;
  return leaf;
}

// An unnamed space originally opened at home still owns its existing terminals.
export function isHomeSession(space) {
  return Boolean(space && !space.machine && !space.named &&
    (!space.folder || space.folder === "~" || localPath(space.folder) === localPath(home())));
}

export function projectName(space) {
  if (isHomeSession(space)) return tr("Home session") + " " + space.index;
  return space.named || !space.folder || space.machine ? space.name : folderName(space.folder);
}

export function projectLocation(space = activeSpace()) {
  const ssh = sshProject(space);
  if (ssh) return { cwd: ssh.folder, on: sshLocation(ssh.target), space: space.id };
  return { cwd: space?.folder || (space && !space.machine ? home() : undefined),
    on: space?.machine ?? null, space: space?.id };
}

function showProject(project) {
  if (project.space) run("space.select", { id: project.space.id });
  else run("space.new", { name: folderName(project.folder), folder: project.folder, machine: "" });
}

export function openServerFolder({ machine, target }, folder) {
  if (machine) {
    const matches = spaces().filter(space => space.machine === machine && space.folder === folder);
    const existing = matches.find(space => space.active) ?? matches[0];
    if (existing) run("space.select", { id: existing.id });
    else run("space.new", { name: folderName(folder, false), folder, machine });
    return;
  }
  const projects = sshProjects();
  const existing = spaces().find(space => {
    const project = sshProject(space, projects);
    return project?.target === target && project.folder === folder;
  });
  if (existing) {
    run("space.select", { id: existing.id });
    return;
  }
  const project = { target, folder };
  setShared(sshProjectsKey, [...projects.filter(item => item.target !== target || item.folder !== folder), project]);
  run("space.new", { name: folderName(folder, false) + " · " + target, folder: home(),
    machine: "", tab: projectTab(project), argv: sshShell(target, folder) });
}

export function terminalTabOptions(space) {
  const ssh = sshProject(space);
  if (ssh) return { space: space.id, name: "SSH · " + ssh.target, argv: sshShell(ssh.target, ssh.folder), folder: home() };
  return { space: space?.id, ...(space?.folder ? { folder: space.folder } : {}) };
}

export function openProjectTab({ space, folder, workspaceName }, options = {}) {
  const args = folder ? { ...options, folder } : { ...options };
  if (space) run("tab.new", { ...args, space: space.id });
  else {
    const { name, ...first } = args;
    run("space.new", { ...first, name: workspaceName || folderName(folder), ...(name ? { tab: name } : {}), machine: "" });
  }
}

let choosing = false;

export function chooseProject(cx, action = showProject, dismiss) {
  if (choosing) return;
  choosing = true;
  cx.spawn(async () => {
    try {
      const folder = await pickFolder({ prompt: tr("Open folder") });
      if (folder) {
        const path = localPath(folder);
        const matches = spaces().filter(space => !space.machine && !sshProject(space) &&
          !isHomeSession(space) && localPath(space.folder) === path);
        await action({ space: matches.find(space => space.active) ?? matches[0], folder });
      }
    } catch (error) {
      notify({ title: tr("Open folder"), body: String(error) });
    } finally {
      choosing = false;
      dismiss?.();
    }
  });
}

export function inProject(cx, action, dismiss) {
  const space = activeSpace();
  if (!space || isHomeSession(space)) {
    chooseProject(cx, action, dismiss);
    return;
  }
  const result = action({ space, folder: space.folder });
  if (result instanceof Promise) {
    cx.spawn(async () => {
      try { await result; }
      finally { dismiss?.(); }
    });
  } else dismiss?.();
}
