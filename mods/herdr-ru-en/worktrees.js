import { exec, openOverlay, panes, spaces } from "herdr";
import { sshProject } from "./projects.js";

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
