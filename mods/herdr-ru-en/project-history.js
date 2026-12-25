import { checking, home, openOverlay, run, setShared, shared, spaces } from "herdr";
import { folderName, localPath, openServerFolder, sshProject, sshProjects, sshWorkspaceKey, sshWorkspacePath } from "./projects.js";

const key = "herdr-customs.ru-en.workspace-history";
function savedProjects() {
  const saved = shared(key);
  return Array.isArray(saved) ? saved.filter(project => typeof project?.folder === "string" && project.folder) : [];
}

const workspaceKey = ({ machine, target, folder }) =>
  JSON.stringify([machine, target, machine || target ? folder : localPath(folder)]);

export function openHistory() {
  openOverlay({ mod: "herdr-ru-en", kind: "dialog", width: 650, height: 510, props: { part: "history" } });
}

function currentProjects() {
  const ssh = sshProjects();
  return spaces().map(space => {
    const remote = sshProject(space, ssh);
    const localHome = !space.machine && (!space.folder || space.folder === "~");
    const project = { folder: remote?.folder ?? (localHome ? home() : space.folder) };
    if (remote) {
      project.target = remote.target;
      project.sshSpaces = [space.id];
    } else if (space.machine) project.machine = space.machine;
    if (space.named) project.name = space.name;
    return { space, project };
  }).filter(({ project }) => project.folder);
}

export function findWorkspace(project) {
  const matches = currentProjects().filter(entry => workspaceKey(entry.project) === workspaceKey(project));
  return (matches.find(entry => entry.space.active) ?? matches[0])?.space;
}

// Keep paths and names even when the last tab closes. No prompts, commands,
// access grants or credentials belong in the shared layout preferences.
export function rememberWorkspaces(previous) {
  if (checking()) return;
  const live = currentProjects().map(({ project }) => project);
  const snapshot = JSON.stringify(live);
  if (!live.length || snapshot === previous) return snapshot;
  const saved = savedProjects();
  const merged = new Map(saved.map(project => [workspaceKey(project), project]));
  for (const project of live) {
    const id = workspaceKey(project);
    if (project.target) {
      const old = merged.get(id)?.sshSpaces ?? [];
      project.sshSpaces = [...new Set([...old, ...project.sshSpaces])];
    }
    merged.set(id, project);
  }
  const next = [...merged.values()];
  if (JSON.stringify(next) !== JSON.stringify(saved)) setShared(key, next);
  return snapshot;
}

export function openWorkspace(project) {
  const space = findWorkspace(project);
  if (space) run("space.select", { id: space.id });
  else if (project.machine || project.target) openServerFolder(project, project.folder);
  else run("space.new", { name: project.name || folderName(project.folder), folder: project.folder, machine: "" });
}

// A local SSH agent runs in a directory keyed by the original space ID.
// Closing and reopening that project allocates a different directory.
export function historyEntries(chats, recent = []) {
  const projects = new Map();
  const add = project => {
    const id = workspaceKey(project);
    if (!projects.has(id)) projects.set(id, { ...project });
    return projects.get(id);
  };
  const saved = savedProjects();
  const roots = new Map();
  const register = project => {
    const entry = add(project);
    if (project.target) {
      if (project.folder) roots.set(localPath(sshWorkspacePath(sshWorkspaceKey(project))), entry);
      if (Array.isArray(project.sshSpaces)) {
        for (const id of project.sshSpaces) roots.set(localPath(sshWorkspacePath(id)), entry);
      }
    }
    return entry;
  };
  for (const { project, space } of currentProjects()) {
    const entry = register(project);
    entry.open = true;
    if (space.active) entry.active = true;
  }
  for (const project of saved) register(project);
  const sshRoot = localPath(sshWorkspacePath("")) + "/";
  // Sessions can also belong to a different Herdr profile on this computer.
  const isSsh = path => path.startsWith(sshRoot) || /\/data\/ssh-workspaces\/(?:sp[a-f0-9]{32}|p-[a-f0-9]{8})$/i.test(path);
  const hints = new Map();
  for (const { folder, ssh } of chats) {
    if (!ssh || !isSsh(localPath(folder))) continue;
    const path = localPath(folder), match = projects.get(workspaceKey(ssh));
    hints.set(path, hints.has(path) && hints.get(path) !== match ? null : match);
  }
  for (const { folder, name } of recent) {
    if (folder && localPath(folder) !== localPath(home()) && !isSsh(localPath(folder))) add({ folder, name });
  }
  const entries = chats.map(chat => {
    const path = localPath(chat.folder);
    const project = isSsh(path) ? roots.get(path) ?? hints.get(path) : add({ folder: chat.folder });
    return { ...chat, project };
  });
  return { chats: entries, projects: [...projects.values()] };
}
