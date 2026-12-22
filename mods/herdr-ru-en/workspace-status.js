// Derived from Herdr App 0.1.18, defaults/mods/workspace-status/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { tr } from "./language.js";
import { sshProject } from "./projects.js";
import { Subscriptions } from "./subscriptions.js";
import { globalShortcut } from "./shortcuts.js";
import { icon } from "./workspace-ui.js";
import { div } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { spaces, theme, run, settings } from "herdr";

export default class WorkspaceStatus {
  init(options, cx) {
    this.quotas = new Subscriptions(options, cx);
    this.width = 1000;
  }

  render() {
    if (this.quotas.details) return this.quotas.panel();
    const t = theme(), space = spaces().find(s => s.active);
    const ssh = sshProject(space);
    const host = space?.machine ?? ssh?.target;
    const title = host || tr("This computer");
    const location = [title, ssh?.folder ?? space?.folder].filter(Boolean).join(" · ");
    const compact = this.width < 600;
    const shortcut = globalShortcut("app.palette");
    const hint = [tr("Command palette"), shortcut].filter(Boolean).join(" · ");
    return h_flex().size_full().min_w(0).px(compact ? 6 : 12).gap(compact ? 6 : 13)
      .items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(12).text_color(t.muted)
      .on_size_change((size, cx) => {
        const width = Math.round(size.width / settings().zoom);
        if (width !== this.width) { this.width = width; cx.notify(); }
      })
      .child(h_flex().id("status-host").flex_none().items_center().gap(6).tooltip(location).accessibility_label(location)
        .child(icon(host ? "server" : "monitor", 14))
        .when(!compact || (Boolean(host) && this.width >= 360), el =>
          el.child(div().max_w(compact ? 84 : 145).truncate().child(title))))
      .when(!ssh && Boolean(space?.branch) && this.width >= 350, el => el.child(
        h_flex().id("status-branch").flex_none().gap(5).items_center().tooltip(space.branch)
          .child(icon("branch", 14))
          .child(div().max_w(compact ? 78 : 150).truncate().text_ellipsis_middle().child(space.branch))))
      .child(this.quotas.strip(t, Boolean(space?.machine)))
      .child(Button.new("palette").tab_index(0).flex().h(24).px(5).gap(8).flex_none().items_center()
        .rounded(5).text_color(t.muted).cursor_pointer().tooltip(hint).accessibility_label(hint)
        .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(() => run("app.palette"))
        .when(compact, el => el.child("⋯"))
        .when(!compact, el => el.child(tr("Commands"))
          .when(Boolean(shortcut), button => button.child(div().text_size(11).text_color(t.dim).child(shortcut)))));
  }
}
