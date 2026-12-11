// Derived from Herdr App 0.1.18, defaults/mods/pane/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { tr } from "./language.js";
import { editorInfo, requestClose } from "./editor-tabs.js";
import { deepSeekColor, deepSeekIconPath, isDeepSeek } from "./projects.js";
import { copyTerminalSelection, focusAndPaste, openCopyView, terminalSelection } from "./terminal-copy.js";
// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "pane" } } } }
// Shows the program's icon (the app's program table), the agent's name or
// the terminal's title, the folder, and the agent's status; toolbar buttons
// copy/paste/open selectable text, and hover buttons split, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane.

import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, notify, spaces, theme, home, layout, window } from "herdr";

// Match the first visible tab frame, including the active child of a stack.
function paneFrame(node) {
  if (!node || node.hidden) return null;
  if (node.content?.tab && node.content.pane) return node.content.pane;
  let children = node.children ?? [];
  if (node.type === "stack") {
    const visible = children.filter(child => !child.hidden);
    children = [visible.find(child => child.id === node.active) ?? visible[0]];
  }
  for (const child of children) {
    const frame = paneFrame(child);
    if (frame) return frame;
  }
  return null;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  if (!h) return cwd;
  if (window()?.platform === "windows") {
    const normCwd = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
    const normHome = h.replace(/\\/g, "/").replace(/\/+$/, "");
    if (normCwd.toLowerCase() === normHome.toLowerCase()) return "~";
    if (normCwd.toLowerCase().startsWith(normHome.toLowerCase() + "/")) {
      return "~" + cwd.slice(normHome.length);
    }
    return cwd;
  }
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

export default class Pane {
  init() {
    this.hovered = false;
    this.copiedUntil = 0;
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, iconName, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (command === "pane.close") requestClose(command, args);
        else run(command, args);
      })
      .child(svg(`mods/pane/${iconName}.svg`).size(14));
  }

  toolIcon(t, id, svgPath, tip, onClick) {
    return div()
      .id(id)
      .h(21)
      .px(4)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(5)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .accessibility_label(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((e, cx) => {
        cx.stop_propagation();
        onClick(e, cx);
      })
      .child(svg(svgPath).size(13).flex_none());
  }

  copyControl(t, pane, terminal, hasSelection) {
    const copied = this.copiedUntil > Date.now();
    const tip = hasSelection
      ? tr("Copy selected text (Ctrl+C / Ctrl+Shift+C)")
      : tr("Copy selected text (Ctrl+C / Ctrl+Shift+C). Hold Shift to select in TUI.");
    const onCopy = (_e, cx) => {
      const res = copyTerminalSelection(terminal, cx);
      if (res.ok) {
        this.copiedUntil = Date.now() + 1500;
        cx.notify();
        cx.timer.after(1550, (cx) => {
          if (this.copiedUntil <= Date.now()) cx.notify();
        });
      } else {
        notify({ title: tr("Copy"), body: tr("Select text first (hold Shift in TUI), or open Text view.") });
      }
    };

    if (copied || hasSelection) {
      return h_flex()
        .id(`ph-copy-${pane}`)
        .h(21)
        .px(7)
        .gap(4)
        .flex_none()
        .items_center()
        .rounded(5)
        .border_1()
        .border_color(copied ? t.done : t.accent)
        .bg(copied ? t.surface : t.selected)
        .text_size(11)
        .font_medium()
        .text_color(copied ? t.done : t.foreground)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .tooltip(tip)
        .accessibility_label(tip)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((e, cx) => {
          cx.stop_propagation();
          onCopy(e, cx);
        })
        .child(svg(copied ? "mods/workspace-chrome/check.svg" : "mods/herdr-ru-en/copy.svg").size(12).flex_none().text_color(copied ? t.done : t.accent))
        .child(copied ? tr("Copied") : tr("Copy"));
    }

    return this.toolIcon(t, `ph-copy-${pane}`, "mods/herdr-ru-en/copy.svg", tip, onCopy);
  }

  render(cx) {
    const t = theme();
    const p = this.me();
    if (!p) return div();
    const tab = spaces().flatMap(s => s.tabs).find(t => t.id === p.tab);
    const file = editorInfo(p.tab)?.pane === p.pane;
    const deepseek = !file && isDeepSeek({ tab, pane: p });
    const name = p.name || (file ? tr("File editor") : null) || (deepseek ? "DeepSeek" : null) || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || tr("shell");
    const pic = deepseek
      ? svg(deepSeekIconPath).size(14).flex_none().text_color(deepSeekColor)
      : icon(p.program, 14, t.dim);
    const st = p.status;
    const pane = p.pane;
    const hasTerminal = !file && Boolean(p.terminal);
    const hasSelection = hasTerminal && Boolean(terminalSelection(p.terminal));
    const bottom = paneFrame(layout())?.header?.position === "bottom";
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(6)
      .items_center()
      .bg(t.background)
      .when(bottom, el => el.border_t(1))
      .when(!bottom, el => el.border_b(1))
      .border_color(t.border)
      .text_size(12)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(folder(p.cwd)))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child(tr("Needs you"))))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(hasTerminal, el => el
        .child(this.copyControl(t, pane, p.terminal, hasSelection))
        .child(this.toolIcon(t, `ph-paste-${pane}`, "mods/herdr-ru-en/paste.svg", tr("Paste (Ctrl+V / Ctrl+Shift+V)"), () => focusAndPaste(p.terminal, pane)))
        .child(this.toolIcon(t, `ph-text-${pane}`, "mods/workspace-chrome/file-text.svg", tr("Copy text view (Ctrl+Shift+Y) — select & copy freely from TUI chats"), () => openCopyView(p.terminal, name))))
      .when(this.hovered, el => el
        .when(hasTerminal, el => el.child(div().w(1).h(12).mx(1).flex_none().bg(t.border)))
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
  }
}
