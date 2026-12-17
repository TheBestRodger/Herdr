import { openOverlay } from "herdr";
import { activeSpace, sshProject } from "./projects.js";

export function launchMenuScope(space = activeSpace()) {
  const ssh = sshProject(space);
  return JSON.stringify([space?.id, space?.machine, ssh?.target, ssh?.folder]);
}

export function openLaunchMenu() {
  openOverlay({ mod: "herdr-ru-en", kind: "popup", width: 370, height: 512, props: { part: "newMenu" } });
}
