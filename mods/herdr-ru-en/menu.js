// Derived from Herdr App 0.1.18, defaults/mods/menu/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { tr, language } from "./language.js";
import { requestClose } from "./editor-tabs.js";
import { sshProject, terminalTabOptions } from "./projects.js";
import {
  copyTerminalSelection,
  focusAndPaste,
  openCopyView,
  terminalDisplayTitle,
  terminalSelection,
} from "./terminal-copy.js";
// Context menus (Herdr's items). Opened as a popup with
// props { tab: "pane" | "tab" | "space" | "global", target }.
// ↑/↓ move, Enter runs, Esc closes. An item is [label, command, args, options?];
// a command "worktree" opens the worktree dialog instead.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, notify, theme, keys, window, terminals, spaces, panes, exec } from "herdr";

// Use the project's root for its worktree actions.
function place(s) {
  if (s.folder) return s.folder;
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(folder, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
}

function items(p, git) {
  p = p ?? {};
  const tg = p.target ?? {};
  switch (p.tab) {
    case "pane": {
      // A kept sub-agent can go back under its parent, still running.
      const all = terminals();
      const term = all.find((t) => t.address === tg.terminal);
      const parent = term?.parent && all.find((t) => t.address === term.parent);
      // Once they go to the program, Shift+right-click still opens this menu.
      const toProgram = term?.labels?.["herdr.right-click"] === "program";
      // A terminal shown outside a tab (a layout terminal block, a window) has
      // no pane to split, zoom or close: its pane is the block's id.
      const inTab = panes().some((pane) => pane.pane === tg.pane);
      const hasTerminal = Boolean(tg.terminal);
      const hasSelection = Boolean(tg.terminal && terminalSelection(tg.terminal));
      const title = tg.terminal ? terminalDisplayTitle(tg.terminal, tg.pane) : undefined;
      return [
        ...(hasTerminal
          ? [
              [
                "Copy",
                "herdr-ru-en.menu-copy",
                { terminal: tg.terminal },
                {
                  disabled: !hasSelection,
                  shortcutFor: ["terminal.copy"],
                  tooltip: hasSelection ? undefined : "Select text first (hold Shift in TUI).",
                },
              ],
              [
                "Paste",
                "herdr-ru-en.menu-paste",
                { terminal: tg.terminal, pane: tg.pane },
                {
                  shortcutFor: window()?.platform === "windows"
                    ? ["terminal.paste_image", "terminal.paste"]
                    : ["terminal.paste"],
                },
              ],
              [
                "Select all",
                "terminal.select_all",
                { terminal: tg.terminal },
                { shortcutFor: ["terminal.select_all"] },
              ],
              [
                "Copy text view…",
                "herdr-ru-en.menu-copy-view",
                { terminal: tg.terminal, title },
                { shortcutFor: ["herdr-ru-en.copy-view"] },
              ],
            ]
          : []),
        ...(inTab
          ? [
              ["Rename", "pane.rename", { pane: tg.pane }, { separator: hasTerminal }],
              ["Split right", "pane.split", { direction: "right", pane: tg.pane }],
              ["Split down", "pane.split", { direction: "down", pane: tg.pane }],
              ["Zoom", "pane.zoom", { pane: tg.pane }],
            ]
          : []),
        ...(term
          ? [
              toProgram
                ? ["Use Herdr right-click menu", "terminal.right_click", { terminal: term.address, to: "menu" }, { separator: !inTab && hasTerminal }]
                : ["Send right-clicks to pane", "terminal.right_click", { terminal: term.address, to: "program" }, { separator: !inTab && hasTerminal }],
            ]
          : []),
        ...(parent ? [[language() === "ru" ? `Вернуть в ${parent.name || parent.address}` : `Send back to ${parent.name || parent.address}`, "terminal.park", { terminal: term.address }]] : []),
        ...(inTab ? [["Close pane", "pane.close", { pane: tg.pane }]] : []),
      ];
    }
    case "tab": {
      const space = spaces().find(item => item.id === tg.space);
      return [
        ["Rename", "tab.rename", { id: tg.id }],
        ["New tab", "tab.new", { ...terminalTabOptions(space), space: tg.space }],
        ["Close", "tab.close", { id: tg.id }],
      ];
    }
    case "space":
      return [
        ["Rename", "space.rename", { id: tg.id }],
        ...(git ? [["New worktree", "worktree", { space: tg.id, action: "new" }], ["Open worktree", "worktree", { space: tg.id, action: "open" }]] : []),
        ...(git === "linked" ? [["Remove worktree", "worktree", { space: tg.id, action: "remove" }]] : []),
        ["Close", "space.close", { id: tg.id }],
      ];
    default:
      return [
        ["Open folder", "herdr-ru-en.open-project", {}],
        ["Keybinds", "app.help", {}],
        ["Theme: Night Run", "app.theme", { name: "herdr-night-run" }],
        ["Theme: paper", "app.theme", { name: "paper" }],
        ["Theme: graphite", "app.theme", { name: "graphite" }],
        ["Theme: ink", "app.theme", { name: "ink" }],
        ["Theme: moss", "app.theme", { name: "moss" }],
        ["Theme: atom one dark", "app.theme", { name: "atom-one-dark" }],
      ];
  }
}

function menuIcon(command, args) {
  if (command === "herdr-ru-en.menu-copy") return "mods/herdr-ru-en/copy.svg";
  if (command === "herdr-ru-en.menu-paste") return "mods/herdr-ru-en/paste.svg";
  if (command === "terminal.select_all") return "mods/herdr-ru-en/select-all.svg";
  if (command === "herdr-ru-en.menu-copy-view") return "mods/workspace-chrome/file-text.svg";
  const name = command.endsWith(".close") ? "x" : command.endsWith(".rename") ? "square-pen" : (command.endsWith(".new") || command === "herdr-ru-en.open-project") ? "plus" : command === "worktree" ? "git-branch" : command === "app.help" ? "terminal" : command === "app.theme" ? "settings" : command === "pane.split" ? (args?.direction === "down" ? "panel-bottom" : "panel-right") : command === "pane.zoom" ? "square" : "terminal";
  return `mods/workspace-chrome/${name}.svg`;
}

function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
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
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

// The key bound to a command, for the hint on the right.
function shortcut(name, args, shortcutFor) {
  const mac = window()?.platform === "macos";
  const all = keys();
  const isAscii = (entry) => /^[\x20-\x7E]+$/.test(entry?.keys ?? "");
  const targets = shortcutFor ?? [name];
  // `pane.split:right` binds pane.split with { direction: "right" }.
  const value = args && Object.values(args)[0];
  for (const target of targets) {
    const matches = all.filter(
      (b) =>
        (b.section === "global" || b.section === "terminal") &&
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

function firstEnabled(list) {
  const idx = list.findIndex((it) => !it[3]?.disabled);
  return idx >= 0 ? idx : 0;
}

function nextEnabled(list, current, delta) {
  if (!list.length) return 0;
  for (let step = 1; step <= list.length; step++) {
    const idx = (current + delta * step + list.length) % list.length;
    if (!list[idx][3]?.disabled) return idx;
  }
  return current;
}

export default class Menu {
  init(_props, cx) {
    this.git = null;
    this.at = firstEnabled(items(props(), this.git));
    this.handle = cx.focus_handle();
    this.handle.focus();
    const p = props();
    const space = p?.tab === "space" && spaces().find((s) => s.id === p.target?.id);
    const folder = space && !sshProject(space) && place(space);
    if (folder)
      cx.spawn(async (cx) => {
        this.git = await checkout(folder, space.machine).catch(() => null);
        cx.notify();
      });
  }

  close() {
    this.handle?.release();
  }

  choose(i, cx) {
    const it = items(props(), this.git)[i];
    if (!it || it[3]?.disabled) return;
    const overlay = props()?.overlay;
    if (it[1] === "herdr-ru-en.menu-copy") {
      const result = copyTerminalSelection(it[2]?.terminal, cx);
      closeOverlay(overlay);
      if (!result.ok) {
        notify({ title: tr("Copy"), body: tr("Select text first (hold Shift in TUI).") });
      }
      return;
    }
    if (it[1] === "herdr-ru-en.menu-paste") {
      closeOverlay(overlay);
      focusAndPaste(it[2]?.terminal, it[2]?.pane);
      return;
    }
    if (it[1] === "herdr-ru-en.menu-copy-view") {
      closeOverlay(overlay);
      openCopyView(it[2]?.terminal, it[2]?.title);
      return;
    }
    closeOverlay(overlay);
    if (it[1] === "worktree") openOverlay({ mod: "worktree", kind: "dialog", ...(it[2].action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }), props: it[2] });
    else if (["tab.close", "pane.close", "space.close"].includes(it[1])) requestClose(it[1], it[2]);
    else run(it[1], it[2]);
  }

  render(cx) {
    const t = theme();
    const list = items(props(), this.git);
    if (this.at >= list.length || list[this.at]?.[3]?.disabled) {
      this.at = firstEnabled(list);
    }
    return v_flex()
      .id("menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .overflow_y_scrollbar()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = nextEnabled(list, this.at, 1);
        else if (e.key === "up") this.at = nextEnabled(list, this.at, -1);
        else if (e.key === "enter") this.choose(this.at, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(
        list.map((it, i) => {
          const opts = it[3] ?? {};
          const disabled = opts.disabled === true;
          const divider =
            i > 0 &&
            (opts.separator ||
              it[1].endsWith(".close") ||
              it[1] === "app.help" ||
              (it[1] === "app.theme" && list[i - 1][1] !== "app.theme"));
          const keyHint = shortcut(it[1], it[2], opts.shortcutFor);
          return v_flex()
            .when(divider, (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
            .child(
              h_flex()
                .id(`mi-${i}`)
                .h(31)
                .px(8)
                .gap(9)
                .rounded(7)
                .items_center()
                .justify_between()
                .text_color(disabled ? t.dim : t.foreground)
                .when(!disabled, (el) => el.cursor_pointer())
                .when(!disabled && i === this.at, (el) => el.bg(t.selected))
                .when(!disabled, (el) => el.hover((s) => s.bg(t.hover)))
                .when(Boolean(opts.tooltip), (el) => el.tooltip(tr(opts.tooltip)))
                .when(!disabled, (el) => el.on_click((_e, cx) => this.choose(i, cx)))
                .child(svg(menuIcon(it[1], it[2])).size(14).flex_none().text_color(disabled ? t.dim : t.muted))
                .child(div().flex_1().min_w(0).truncate().child(tr(it[0])))
                .when(Boolean(keyHint), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(keyHint))),
            );
        }),
      );
  }
}
