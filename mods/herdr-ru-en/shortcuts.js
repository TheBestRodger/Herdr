// Derived from Herdr App 0.1.18, defaults/mods/menu/main.js (Apache-2.0).
import { keys, window } from "herdr";

export function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "Shift", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : "+");
  }).join(", ");
}

// The key bound to a command, for the hint on the right.
export function shortcut(name, args, shortcutFor, sections = ["global", "terminal"], all = keys()) {
  const mac = window()?.platform === "macos";
  const isAscii = (entry) => /^[\x20-\x7E]+$/.test(entry?.keys ?? "");
  const targets = shortcutFor ?? [name];
  // `pane.split:right` binds pane.split with { direction: "right" }.
  const value = args ? Object.values(args)[0] : undefined;
  for (const target of targets) {
    const matches = all.filter(
      (b) =>
        sections.includes(b.section) &&
        (b.action === target || (value !== undefined && b.action === `${target}:${value}`)),
    );
    if (!matches.length) continue;
    const latin = matches.filter((b) => isAscii(b) && !b.keys.includes("insert"));
    latin.sort((a, b) => a.keys.length - b.keys.length);
    const chosen = latin[0] ?? matches.find(isAscii) ?? matches[0];
    return formatShortcut(chosen?.keys, mac);
  }
  return "";
}

export const globalShortcut = name => shortcut(name, null, null, ["global"]);
