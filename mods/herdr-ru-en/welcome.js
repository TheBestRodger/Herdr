import { div, svg } from "gpui-kit";
import { Button, v_flex } from "gpui-base";
import { theme, run, settings } from "herdr";
import { tr } from "./language.js";
import { chooseProject } from "./projects.js";
import { openHistory } from "./project-history.js";
import { chooseServer } from "./servers.js";
import { icon } from "./workspace-ui.js";

export default class Welcome {
  render() {
    const t = theme();
    const action = (id, label, glyph, click, primary = false) =>
      Button.new("welcome-" + id).tab_index(0).h(44).w_full().flex_none().px(14)
        .flex().items_center().gap(12).rounded(8).cursor_pointer().accessibility_label(label)
        .bg(primary ? t.solid : t.surface).text_color(primary ? t.solid_foreground : t.foreground)
        .hover(s => primary ? s.opacity(0.9) : s.bg(t.hover)).on_click(click)
        .child(icon(glyph, 17)).child(div().flex_1().min_w(0).truncate().font_medium().child(label))
        .child(icon("chevron-right", 14));

    return v_flex().size_full().min_h(0).relative().overflow_hidden().bg(t.background).rounded(8)
      .when(settings().theme === "herdr-night-run", el => el.child(svg("mods/herdr-ru-en/night-route.svg")
        .absolute().bottom(0).right(0).w(480).h(246).text_color(t.accent).opacity(0.18)))
      .child(v_flex().id("welcome").size_full().min_h(0).overflow_y_scrollbar().px(22)
        .items_center().text_color(t.foreground).text_size(13)
        .child(div().flex_1().min_h(22))
        .child(v_flex().w_full().max_w(360).flex_none().gap(8)
          .child(svg("mods/herdr-ru-en/night-run.svg").w(44).h(33).text_color(t.accent).mb(8))
          .child(div().text_size(24).font_semibold().child(tr("Start a project")))
          .child(div().text_color(t.muted).mb(14).child(tr("Choose a folder for your terminals and agents.")))
          .child(action("folder", tr("Open folder"), "folder", (_e, cx) => chooseProject(cx), true))
          .child(action("server", tr("Choose server"), "server", chooseServer))
          .child(action("terminal", tr("New terminal"), "terminal", () => run("tab.new")))
          .child(action("history", tr("Open history"), "clock", openHistory)))
        .child(div().flex_1().min_h(22)));
  }
}
