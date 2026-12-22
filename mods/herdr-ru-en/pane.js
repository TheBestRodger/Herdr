// Derived from Herdr App 0.1.18, defaults/mods/pane/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { tr } from "./language.js";
import { shortcut } from "./shortcuts.js";
import { fileHeading, findBlock, iconButton } from "./workspace-ui.js";
import { statusMark, statusLabel } from "./infographics.js";
import { editorInfo, requestClose } from "./editor-tabs.js";
import { deepSeekColor, deepSeekIconPath, isDeepSeek } from "./projects.js";
import { copyTerminalSelection, focusAndPaste, openCopyView, terminalSelection } from "./terminal-copy.js";
import { div, svg, image } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { panes, props, run, notify, spaces, theme, keys, layout, window, settings, openOverlay } from "herdr";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function terminalHints() {
  const bindings = keys();
  return (label, ...actions) => {
    const key = shortcut(actions[0], null, actions, ["terminal", "global"], bindings);
    return key ? label + " · " + key : label;
  };
}

export default class Pane {
  init() {
    this.width = 600;
    this.copiedUntil = 0;
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, iconName, label, command, args) {
    return this.toolIcon(t, id, `mods/pane/${iconName}.svg`, tr(label), () => {
      if (command === "pane.close") requestClose(command, args);
      else run(command, args);
    });
  }

  toolIcon(t, id, svgPath, tip, onClick) {
    return iconButton(t, id, tip, svg(svgPath).size(14).flex_none(), (event, cx) => {
      cx.stop_propagation();
      onClick(event, cx);
    }).size(26);
  }

  copyControl(t, pane, terminal, hasSelection, hint) {
    const copied = this.copiedUntil > Date.now();
    const tip = hint(tr(hasSelection ? "Copy selected text" : "Copy selected text. Hold Shift to select in a TUI."), "terminal.copy");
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
      return Button.new(`ph-copy-${pane}`).tab_index(0).flex()
        .h(25)
        .px(6)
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
        .when(this.width >= 445, el => el.child(copied ? tr("Copied") : tr("Copy")));
    }

    return this.toolIcon(t, `ph-copy-${pane}`, "mods/herdr-ru-en/copy.svg", tip, onCopy);
  }

  render(cx) {
    const t = theme();
    const p = this.me();
    if (!p) return div();
    const tab = spaces().flatMap(s => s.tabs).find(t => t.id === p.tab);
    const entry = editorInfo(p.tab);
    const file = entry && entry.pane === p.pane;
    const deepseek = !file && isDeepSeek({ tab, pane: p });
    const title = p.title === p.terminal ? null : p.title;
    const name = p.name || (file && tr("File editor")) || (deepseek && "DeepSeek") ||
      ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || tr("shell");
    const pic = deepseek
      ? svg(deepSeekIconPath).size(14).flex_none().text_color(deepSeekColor)
      : icon(p.program, 14, t.dim);
    const st = p.status;
    const pane = p.pane;
    const hasTerminal = !file && Boolean(p.terminal);
    const hasSelection = hasTerminal && Boolean(terminalSelection(p.terminal));
    const hint = hasTerminal ? terminalHints() : null;
    const bottom = findBlock(layout(), "main")?.content?.pane?.header?.position === "bottom";
    const compact = this.width < (hasTerminal ? 402 : 292);
    const split = tab?.panes > 1;
    const showState = split && ["working", "blocked", "done"].includes(st);
    const more = (_event, cx) => {
      cx.stop_propagation();
      openOverlay({ mod: "herdr-ru-en", kind: "popup", width: 296, height: 376,
        props: { tab: "pane", target: { pane, terminal: p.terminal } } });
    };
    return h_flex().id(`pane-head-${pane}`).size_full().min_w(0).pl(11).pr(6).gap(3)
      .items_center().bg(t.background).text_size(12.5)
      .when(bottom, el => el.border_t(1))
      .when(!bottom, el => el.border_b(1)).border_color(t.border)
      .on_size_change((size, cx) => {
        const width = Math.round(size.width / settings().zoom);
        if (width !== this.width) { this.width = width; cx.notify(); }
      })
      .on_click(() => run("pane.focus", { pane }))
      .when(file, el => el.child(fileHeading(t, entry)))
      .when(!file, el => el.child(h_flex().flex_1().min_w(0).gap(8).items_center().overflow_hidden()
        .tooltip([name, p.cwd, st && statusLabel(st)].filter(Boolean).join(" · "))
        .when(Boolean(pic), row => row.child(pic))
        .child(div().min_w(0).max_w(210).truncate().font_medium().text_color(t.foreground).child(name))
        .when(!compact && Boolean(p.cwd), row => row.child(div().flex_1().min_w(0).truncate()
          .text_ellipsis_middle().text_color(t.dim).child(p.cwd)))))
      .when(showState, el => el.child(statusMark(t, st)))
      .when(hasTerminal, el => el.child(this.copyControl(t, pane, p.terminal, hasSelection, hint))
        .when(this.width >= 218, row => row.child(this.toolIcon(t, `ph-paste-${pane}`, "mods/herdr-ru-en/paste.svg",
          hint(tr("Paste"), ...(window()?.platform === "windows" ? ["terminal.paste_image", "terminal.paste"] : ["terminal.paste"])), () => focusAndPaste(p.terminal, pane))))
        .when(this.width >= 252, row => row.child(this.toolIcon(t, `ph-text-${pane}`, "mods/workspace-chrome/file-text.svg",
          hint(tr("Copy text view…"), "herdr-ru-en.copy-view"), () => openCopyView(p.terminal, name)))))
      .when(compact, el => el.child(iconButton(t, "pane-menu-" + pane, tr("Pane actions"), "⋯", more)))
      .when(!compact, el => el
        .when(hasTerminal, bar => bar.child(div().w(1).h(14).mx(4).flex_none().bg(t.border)))
        .child(this.button(t, `ph-r-${pane}`, "split-right", "Split right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "Split down", "pane.split", { direction: "down", pane }))
        .when(split || p.zoomed, bar => bar.child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "Zoom", "pane.zoom", { pane })))
        .when(split, bar => bar.child(this.button(t, `ph-x-${pane}`, "close", "Close pane", "pane.close", { pane }))));
  }
}
