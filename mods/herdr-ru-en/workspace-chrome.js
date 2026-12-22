// Derived from Herdr App 0.1.18, defaults/mods/workspace-chrome/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { tr } from "./language.js";
import { openHistory } from "./project-history.js";
import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, run, props, window, updates, settings } from "herdr";
import { icon, iconButton, isRail, sidebarWidth, toggleSidebar } from "./workspace-ui.js";

export default class WorkspaceChrome {
  render() {
    const t = theme(), width = sidebarWidth(), collapsed = isRail(width);
    if (props()?.footer) {
      const row = (id, glyph, label, action) => h_flex().id(id).relative().h(32).gap(7)
        .items_center().justify_center().rounded(6).accessibility_label(label)
        .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_click(action).child(icon(glyph))
        .when(width < 232, el => el.tooltip(label))
        .when(width >= 232, el => el.child(label));
      const ready = div().size(6).rounded_full().bg(t.accent);
      return h_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).text_size(12.5)
        .items_center().justify_center().px(collapsed ? 0 : 8).gap(collapsed ? 0 : 4)
        .when(collapsed, el => el.flex_col())
        .child(row("history", "clock", tr("History"), openHistory)
          .when(collapsed, el => el.w(34).h(23)).when(!collapsed, el => el.flex_1()))
        .child(row("settings", "settings", tr("Settings"), () => run("app.settings"))
          .when(collapsed, el => el.w(34).h(23)).when(!collapsed, el => el.flex_1())
          .when(Boolean(updates().app.ready), el => el.child(ready.absolute().top(4).right(4))));
    }
    const night = settings().theme === "herdr-night-run";
    const mac = window()?.platform === "macos" && !window()?.fullscreen;
    return h_flex().size_full().bg(t.chrome).pl(collapsed ? 0 : mac ? 78 : 15).pr(collapsed ? 0 : 8)
      .gap(4).items_center().justify_center().border_b(1).border_color(t.border)
      .when(!collapsed, el => el.child(h_flex().flex_1().min_w(0).gap(8).items_center().overflow_hidden()
        .child(night ? svg("mods/herdr-ru-en/night-run.svg").w(26).h(20).flex_none().text_color(t.accent)
          : image("frame/welcome/herdr.png").size(20).rounded(5))
        .when(!mac || width >= 240, b => b.child(div().font_semibold().text_size(15).text_color(t.foreground).child("Herdr")))))
      .when(!collapsed && (!mac || width >= 190), el => el.child(
        iconButton(t, "search", tr("Find a tab"), icon("search", 16), () => run("mod.open", { name: "picker" }))))
      .when(!(collapsed && mac), el => el.child(iconButton(t, "sidebar-toggle",
        tr(collapsed ? "Expand sidebar" : "Collapse sidebar"), icon("sidebar", 16), toggleSidebar)));
  }
}
