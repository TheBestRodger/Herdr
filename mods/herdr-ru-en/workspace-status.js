// Derived from Herdr App 0.1.18, defaults/mods/workspace-status/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { tr } from "./language.js";
import { agentDot, projectActivity } from "./infographics.js";
import { sshProject } from "./projects.js";
import { Subscriptions } from "./subscriptions.js";
import { globalShortcut } from "./shortcuts.js";
import { icon } from "./workspace-ui.js";
import { div } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { agents, spaces, theme, run, settings } from "herdr";

// Equal outer slots keep the limits on the window axis even with a long
// branch or machine name on one side and only a shortcut on the other.
export function statusLayout(width) {
  const padding = width < 600 ? 6 : 12;
  const gap = width < 600 ? 6 : 12;
  const room = Math.max(0, width - 2 * (padding + gap));
  const side = Math.max(0, Math.floor(Math.min(room / 4, (room - 108) / 2)));
  return { padding, gap, side };
}

export default class WorkspaceStatus {
  init(options, cx) {
    this.quotas = new Subscriptions(options, cx);
    this.width = 1000;
  }

  close() {
    this.quotas?.close();
  }

  render() {
    if (this.quotas.details) return this.quotas.panel();
    const t = theme(), space = spaces().find(s => s.active);
    const ssh = sshProject(space);
    const host = space?.machine ?? ssh?.target;
    const title = host || tr("This computer");
    const location = [title, ssh?.folder ?? space?.folder].filter(Boolean).join(" · ");
    const { padding, gap, side } = statusLayout(this.width);
    const activity = space && projectActivity(space, agents().filter(agent => agent.space === space.id));
    const showAgents = activity && side >= 110;
    const branch = !ssh && space?.branch && side >= (showAgents ? 188 : 96);
    const showHost = side >= 125 && (!branch || side >= 290 || host);
    const compact = side < 155;
    const shortcut = globalShortcut("app.palette");
    const hint = [tr("Command palette"), shortcut].filter(Boolean).join(" · ");
    return h_flex().size_full().min_w(0).px(padding).gap(gap)
      .items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(12).text_color(t.muted)
      .on_size_change((size, cx) => {
        const width = Math.round(size.width / settings().zoom);
        if (width !== this.width) { this.width = width; cx.notify(); }
      })
      .child(h_flex().id("status-left").w(side).min_w(0).flex_none().items_center().gap(10).overflow_hidden()
        .child(h_flex().id("status-host").min_w(0).items_center().gap(6).tooltip(location).accessibility_label(location)
          .child(icon(host ? "server" : "monitor", 14))
          .when(Boolean(showHost), el => el.child(div().min_w(0).max_w(145).truncate().child(title))))
        .when(Boolean(branch), el => el.child(
          h_flex().id("status-branch").min_w(0).gap(5).items_center().tooltip(space.branch)
            .child(icon("branch", 14))
            .child(div().min_w(0).max_w(150).truncate().text_ellipsis_middle().child(space.branch))))
        .when(Boolean(showAgents), el => el.child(
          h_flex().id("status-agents").gap(5).flex_none().items_center().tooltip(activity.hint).accessibility_label(activity.hint)
            .child(agentDot(t, activity.state))
            .when(side >= 320, row => row.child(activity.label).child(div().text_color(t.dim).child("·")))
            .when(side >= 194, row => row.child(tr("Working")))
            .child(div().font_family("Cascadia Mono").text_size(11.5).text_color(activity.counts.working ? t.working : t.muted)
              .child(side >= 320 ? String(activity.counts.working) : activity.counts.working + "/" + activity.total)))))
      .child(this.quotas.strip(t, Boolean(space?.machine)))
      .child(h_flex().id("status-right").w(side).min_w(0).flex_none().items_center().justify_end()
        .child(Button.new("palette").tab_index(0).flex().h(24).px(5).gap(8).min_w(0).items_center()
          .rounded(5).text_color(t.muted).cursor_pointer().tooltip(hint).accessibility_label(hint)
          .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(() => run("app.palette"))
          .when(compact, el => el.child("⋯"))
          .when(!compact, el => el.child(tr("Commands"))
            .when(Boolean(shortcut), button => button.child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(shortcut))))));
  }
}
