// Derived from Herdr App 0.1.18, defaults/mods/tabs/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { language, selectLanguage, tr } from "./language.js";
import { editorInfo, requestClose } from "./editor-tabs.js";
import { chooseProject, deepSeekColor, deepSeekIconPath, isDeepSeek, openLaunchMenu, rememberSshSpaces } from "./projects.js";
import { openHistory, rememberWorkspaces } from "./project-history.js";
import { openFileSearch } from "./file-search.js";
import { chooseServer } from "./servers.js";
import { openOrchestration } from "./orchestration.js";
import { openCopyView } from "./copy-view.js";
import { div, svg, image } from "gpui-kit";
import { Button, h_flex, Radio, v_flex, ScrollHandle } from "gpui-base";
import { checking, nextCommand, spaces, panes, machines, run, openOverlay, closeOverlay, props, theme, window, layout, settings } from "herdr";
import { agentTitle, findBlock, icon, iconButton, isRail, leadPanes, sidebarWidth, stopPress } from "./workspace-ui.js";

const languageChoices = [["ru", "RU", "Русский"], ["en", "EN", "English"]];

export function languageSwitch(t) {
  const current = language();
  return h_flex().id("layout-language").role("radio_group").accessibility_label("Русский / English")
    .tooltip("Русский / English").flex_none().h(30).mx(3).p(2).gap(1).items_center().rounded(7).bg(t.canvas)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .children(languageChoices.map(([code, label, name]) => {
      const active = code === current;
      return Radio.new(`language-${code}`).checked(active).tab_index(0)
        .accessibility_label(name).w(30).h(26).flex_none()
        .flex().items_center().justify_center().rounded(5).text_size(11).font_semibold()
        .bg(active ? t.selected : t.canvas).text_color(active ? t.accent : t.dim)
        .when(!active, el => el.cursor_pointer().hover(style => style.bg(t.hover).text_color(t.foreground)))
        .on_change(() => selectLanguage(code)).child(label);
    }));
}

// The tabs instance owns the single subscription for the lifetime of the layout.
function watchWorkspaceCommands(cx) {
  if (!cx?.spawn || checking()) return;
  cx.spawn(async task => {
    for (;;) {
      const command = await nextCommand();
      if (!command) return;
      if (command === "launch") openLaunchMenu();
      if (command === "open-project") chooseProject(task);
      if (command === "history") openHistory();
      if (command === "search-files") openFileSearch();
      if (command === "choose-server") chooseServer();
      if (command === "orchestration") openOrchestration(task);
      if (command === "copy-view") openCopyView();
    }
  });
}

const panels = [
  ["files", "Files", "folder"],
  ["changes", "Changes", "git-branch"],
  ["context", "Context", "layers"],
];

function selectPanel(id) {
  if (id) {
    run("layout.select", { stack: "panel-body", child: id });
    run("layout.show", { id: "panel" });
  } else run("layout.hide", { id: "panel" });
}

export class PanelMenu {
  render() {
    const t = theme();
    const { active, enabled, overlay } = props();
    return v_flex().p(5).bg(t.popover).text_color(t.foreground).text_size(13)
      .children(panels.filter(([id]) => enabled.includes(id)).map(([id, label, glyph]) =>
        Button.new("panel-" + id).tab_index(0).h(32).flex().items_center().gap(8).px(8).rounded(6)
          .when(id === active, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
          .on_click(() => { closeOverlay(overlay); selectPanel(active === id ? null : id); })
          .child(icon(glyph)).child(tr(label))));
  }
}

function label(tab, lead) {
  if (lead?.program?.agent) return agentTitle(tab, lead);
  return tab.named ? tab.name : lead?.program?.name || tr("Terminal");
}

// Show the filename alone unless two open files would have the same label.
function fileLabels(tabs) {
  const names = new Map(), counts = new Map();
  for (const tab of tabs) {
    const file = editorInfo(tab.id);
    if (!file) continue;
    const automatic = tab.name === file.path || !tab.name;
    const name = automatic ? file.path.split(/[\\/]/).pop() : tab.name;
    names.set(tab.id, { file, name, automatic });
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  for (const item of names.values()) {
    if (item.automatic && counts.get(item.name) > 1) item.name = item.file.path;
  }
  return names;
}

export default class Tabs {
  init(_props, cx) {
    watchWorkspaceCommands(cx);
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.width = null;
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
  }

  close() {
    this.scroll?.release();
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!panel) return;
    if (!space) {
      this.space = null;
      this.pending = null;
      if (!panel.hidden) selectPanel(null);
      return;
    }
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      // After the welcome screen there is no previous project's panel to
      // clear. A panel explicitly opened along with the first folder wins.
      const first = this.space == null;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          selectPanel(want);
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  syncStage(root, stage, panel, space, selected) {
    if (!stage || !panel || this.width === null) return;
    const row = findBlock(root, "work-body");
    if (!row) return;
    const padding = Array.isArray(row.padding) ? row.padding[1] : row.padding;
    const minimum = stage.min + panel.min + 2 * (padding ?? 0) + (row.gap ?? 0) + (row.divider?.width ?? 0);
    const panelOnly = Boolean(space && !panel.hidden && this.width < minimum);
    if (Boolean(stage.hidden) !== panelOnly) run(panelOnly ? "layout.hide" : "layout.show", { id: stage.id });
    if (panelOnly && stage.hidden && space.id === this.space && this.selected && selected !== this.selected) {
      selectPanel(null);
      run("layout.show", { id: stage.id });
    }
  }

  render() {
    rememberSshSpaces();
    this.workspaceSnapshot = rememberWorkspaces(this.workspaceSnapshot);
    const t = theme();
    const root = layout(), w = window(), sidebar = findBlock(root, "sidebar");
    const space = spaces().find(p => p.active);
    const stage = findBlock(root, "stage"), want = space ? "main" : "welcome";
    // A cold Core starts with an empty snapshot. Keep the saved pane and
    // side panel in place until the first workspace read finishes.
    const restoring = !space && machines().some(machine => machine.layout === "loading");
    if (!restoring && stage) {
      if (stage.active !== want) run("layout.select", { stack: stage.id, child: want });
      const agents = findBlock(sidebar, "agents");
      // The macOS rail keeps its expand control at the foot of the agent list.
      const savedOnly = !space && !isRail(sidebarWidth(root));
      if (agents && Boolean(agents.hidden) !== savedOnly) {
        run(savedOnly ? "layout.hide" : "layout.show", { id: agents.id });
      }
    }

    // Reserve room for native titlebar controls before choosing compact buttons.
    const available = (this.width ?? 1000) - (w?.buttons ? 96 : 0) - (sidebar?.hidden ? 32 : 0);
    const compact = available < 660, tight = available < 410, tiny = available < 375;
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const panel = findBlock(root, "panel"), body = findBlock(root, "panel-body");
    const enabled = (body?.children ?? []).map(child => child.id);
    const current = panel && !panel.hidden ? body?.active : null;
    // Once even the two minimum widths no longer fit, show the selected
    // side panel in the work area. Never change the person's divider ratio.
    if (!restoring) {
      this.syncStage(root, stage, panel, space, selected);
      this.syncPanel(space, panel, body, enabled);
    }
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const leads = leadPanes(panes());
    const files = fileLabels(shown);
    const item = (c, i) => {
      const lead = leads.get(c.id);
      const program = lead?.program;
      const { file, name } = files.get(c.id) ?? { name: label(c, lead) };
      const deepseek = !file && isDeepSeek({ tab: c, pane: lead });
      const hint = [file?.path || name, file?.dirty ? tr("Unsaved changes") : "", c.status === "blocked" ? tr("Needs you") : ""].filter(Boolean).join(" · ");
      return h_flex().id(`tab-${c.id}`).relative().h(32).pl(10).pr(c.active ? 5 : 10).gap(6).rounded(6)
        .items_center().flex_none().text_size(12.5).cursor_pointer().tooltip(hint).accessibility_label(hint)
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .text_color(c.active ? t.foreground : t.muted)
        .when(c.active, el => el.bg(t.selected).font_medium())
        .when(!c.active, el => el.hover(s => s.bg(t.hover).text_color(t.foreground)))
        .on_mouse_down("left", (e, cx) => {
          cx.stop_propagation();
          this.pressed = c.id;
          if (e.click_count === 2) run("tab.rename", { id: c.id });
        })
        .on_mouse_up("left", () => {
          const from = this.pressed;
          this.pressed = null;
          if (from === c.id) {
            if (stage?.hidden && c.active) selectPanel(null);
            run("tab.select", { id: c.id });
          }
          else if (from && shown.some(tab => tab.id === from)) run("tab.move", { id: from, index: i + 1 });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "herdr-ru-en", kind: "popup", width: 238, height: 116, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(file), el => el
          .child(svg("mods/workspace-chrome/file-text.svg").size(14).flex_none().text_color(c.active ? t.accent : t.muted)))
        .when(deepseek, el => el.child(svg(deepSeekIconPath).size(14).flex_none().text_color(deepSeekColor)))
        .when(!file && !deepseek && Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(this.labelWidth ?? 170).truncate().text_ellipsis_middle().child(name))
        .when(c.zoomed, el => el.child(svg("mods/pane/unzoom.svg").size(12).text_color(t.muted)))
        .when(Boolean(file?.dirty), el => el.child(div().size(6).flex_none().rounded(3).bg(t.blocked)))
        .when(c.status === "blocked", el => el.child(div().text_size(12).font_bold().text_color(t.blocked).child("!")))
        .when((!c.active || sidebar?.hidden) && (c.status === "working" || c.status === "done"), el =>
          el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(iconButton(t, "close-" + c.id, tr("Close tab"), icon("x", 13),
          (_e, cx) => { cx.stop_propagation(); requestClose("tab.close", { id: c.id }); }).size(21)));
    };
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panelButton = ([id, title, glyph]) => {
      const on = current === id, label = tr(title);
      return Button.new("panel-" + id).tab_index(0).h(30).px(8).gap(6).flex_none().flex().items_center().rounded(6)
        .cursor_pointer().text_size(12.5).text_color(on ? t.accent : t.muted)
        .when(on, el => el.bg(t.selected).font_medium()).when(!on, el => el.hover(s => s.bg(t.hover).text_color(t.foreground)))
        .on_mouse_down("left", stopPress).on_click(() => selectPanel(on ? null : id))
        .tooltip(label).accessibility_label(label).child(icon(glyph))
        .when(!compact, el => el.child(label));
    };
    return h_flex().id("bilingual-tab-bar").size_full().min_w(0).pr(6).pl(lightsPadding).gap(tight ? 1 : 3)
      .items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_size_change((size, cx) => {
        const width = Math.round(size.width / settings().zoom);
        if (width !== this.width) { this.width = width; cx.notify(); }
      })
      .on_mouse_up("left", () => { this.pressed = null; })
      .when(Boolean(sidebar?.hidden), el => el.child(iconButton(t, "restore-sidebar", tr("Expand sidebar"),
        icon("sidebar", 16), () => run("layout.show", { id: "sidebar" }))))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(2).overflow_x_scrollbar().track_scroll(this.scroll)
        .on_scroll_wheel(e => this.wheel(e))
        .on_size_change((size, cx) => {
          this.labelWidth = Math.max(32, Math.min(170, Math.floor(size.width / settings().zoom) - 92));
          if (active >= 0) this.scroll.scroll_to_item(active);
          cx.notify();
        })
        .children(shown.map(item)))
      .when(Boolean(space), el => el.child(Button.new("tab-new").tab_index(0).h(30).px(tight ? 7 : 10).gap(6).flex_none().flex()
        .items_center().justify_center().rounded(6).text_size(12.5).font_semibold().cursor_pointer()
        .bg(t.solid).text_color(t.solid_foreground).hover(style => style.opacity(0.88))
        .tooltip(tr("Open launch menu")).accessibility_label(tr("Open launch menu"))
        .on_mouse_down("left", stopPress).on_click(openLaunchMenu).child(icon("plus"))
        .when(!tight, b => b.child(tr("Launch")))))
      .when(Boolean(space) && enabled.length > 0 && !tiny, el => el
        .child(div().w(1).h(18).mx(tight ? 2 : 6).flex_none().bg(t.border))
        .children(panels.filter(([id]) => enabled.includes(id)).map(panelButton)))
      .when(Boolean(space) && enabled.length > 0 && tiny, el => el
        .child(iconButton(t, "panels", tr("Side panels"), icon("panel-right"), () =>
          openOverlay({ mod: "herdr-ru-en", kind: "popup", width: 184, height: 110,
            props: { part: "panelMenu", active: current, enabled } })).when(Boolean(current), button => button.bg(t.selected).text_color(t.accent))))
      .child(languageSwitch(t))
      .when(w?.buttons, el => el
        .child(iconButton(t, "minimize", tr("Minimize window"), w.platform === "windows" ? svg("mods/tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(iconButton(t, "maximize", tr(w.maximized ? "Restore window" : "Maximize window"), w.platform === "windows" ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(iconButton(t, "close-window", tr("Close window"), w.platform === "windows" ? svg("mods/tabs/win-close.svg").size(16) : icon("x"), () => requestClose("window.close"))));
  }
}
