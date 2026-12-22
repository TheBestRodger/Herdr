// Derived from Herdr App 0.1.18, defaults/mods/new-menu/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { deepSeekColor, deepSeekIconPath, setSshAgentAccess, sshAgentAccessGranted, sshProject, terminalTabOptions } from "./projects.js";
import { globalShortcut, shortcut } from "./shortcuts.js";
import { inspectCheckout, openWorktree } from "./worktrees.js";
import { icon, iconButton } from "./workspace-ui.js";
import { tr } from "./language.js";
import { agentLaunchCatalog, agentLaunchId } from "./agent-catalog.js";
import { launchMenuScope } from "./launch-menu-entry.js";
import { withCodexModels } from "./codex-models.js";
import { openOptions, startAgent as startPreset } from "./launchers.js";
import { CONFIGURABLE_AGENTS, describeAgentOptions } from "./agent-settings.js";
import { openOrchestration } from "./orchestration.js";
import { div, svg, image } from "gpui-kit";
import { Button, Checkbox, h_flex, v_flex } from "gpui-base";
import { theme, spaces, knownAgents, run, closeOverlay, props, window, shared, setShared } from "herdr";

// The last agents each machine reported, shown at once while knownAgents() checks again.
const KNOWN = "new-menu.agents";
const active = () => spaces().find(space => space.active);

export default class NewMenu {
  init(_props, cx) {
    const space = active();
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.checking = true;
    this.scope = launchMenuScope(space);
    const machine = space?.machine;
    const where = machine ?? "";
    this.agents = shared(KNOWN)?.[where] ?? [];
    cx.spawn(async task => {
      const checkout = await inspectCheckout(space);
      if (this.closed || !checkout || launchMenuScope(active()) !== this.scope) return;
      this.checkout = checkout;
      task.notify();
    });
    cx.spawn(async cx => {
      try {
        const discovered = await knownAgents({ on: machine });
        if (this.closed || launchMenuScope(active()) !== this.scope) return;
        this.agents = discovered;
        setShared(KNOWN, { ...shared(KNOWN), [where]: this.agents });
      } catch {
        if (this.closed || launchMenuScope(active()) !== this.scope) return;
        this.agents = [];
        this.failed = true;
      }
      this.checking = false;
      cx.notify();
    });
  }

  close() {
    this.closed = true;
    this.handle?.release();
  }

  row(id, glyph, name, action, key = "", detail = "") {
    const t = theme();
    const label = [name, detail, key].filter(Boolean).join(" · ");
    return Button.new(id).tab_index(0).h(detail ? 46 : 34).w_full().px(9).gap(10).rounded(6).flex().items_center()
      .flex_none().cursor_pointer().text_color(t.foreground).hover(s => s.bg(t.hover))
      .accessibility_label(label).on_click((event, cx) => action(cx, event))
      .child(glyph)
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().child(name))
        .when(Boolean(detail), el => el.child(div().truncate().tooltip(detail).text_size(11.5).text_color(t.muted).child(detail))))
      .when(Boolean(key), el => el.child(div().px(5).py(1).rounded(4).bg(t.raised)
        .text_size(11).text_color(t.muted).child(key)));
  }

  render() { return withCodexModels(() => this.renderMenu()); }

  renderMenu() {
    const t = theme();
    const space = active();
    const ssh = sshProject(space);
    const overlay = props()?.overlay;
    const dismiss = () => closeOverlay(overlay);
    const menuScope = this.scope ?? launchMenuScope(space);
    const isCurrent = () => launchMenuScope(active()) === menuScope;
    const afterClose = action => () => { const current = isCurrent(); dismiss(); if (current) action(); };
    const startAgent = (agent, cx, event) => {
      if (!isCurrent()) return dismiss();
      const replaceKey = agentLaunchId(agent) === "deepseek" && canReplaceDeepSeekKey && event?.modifiers?.shift === true;
      return startPreset(replaceKey ? "deepseek" : agent, replaceKey, cx, dismiss);
    };
    const menu = v_flex().id("new-menu").w_full().min_h(0).max_h(504).overflow_y_scrollbar()
      .bg(t.popover).p(7).text_color(t.foreground).text_size(13).track_focus(this.handle);
    if (!isCurrent()) return menu.child(div().p(10).text_color(t.muted).child(tr("The project changed. Reopen the launch menu.")));
    const { launchable, unavailable } = agentLaunchCatalog(this.agents, { machine: space?.machine, failed: this.failed });
    const canReplaceDeepSeekKey = !ssh && !space?.machine && window()?.platform === "windows";
    const accessLabel = tr("Allow agent SSH access");
    const separator = () => div().h(1).mx(5).my(6).flex_none().bg(t.border);
    const loading = this.checking && !this.agents.length;
    return menu.on_key_down((e, cx) => {
        if (e.key === "escape") return dismiss();
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        const agent = /^[1-9]$/.test(e.key) ? launchable[Number(e.key) - 1] : null;
        if (agent) startAgent(agent, cx);
      })
      .child(this.row("terminal", icon("terminal", 16), tr("Terminal"),
        afterClose(() => run("tab.new", terminalTabOptions(space))), globalShortcut("tab.new")))
      .child(this.row("orchestration", icon("git-branch", 16).text_color(t.accent), tr("Orchestration"), cx => {
        if (!isCurrent()) return dismiss();
        dismiss();
        openOrchestration(cx);
      }, shortcut("herdr-ru-en.orchestration", null, null, ["layout:herdr-ru-en", "global"])))
      .child(separator())
      .child(div().px(9).py(5).flex_none().text_size(12).font_semibold().text_color(t.muted).child(tr("Start an agent")))
      .when(Boolean(ssh), el => el.child(
        Checkbox.new("allow-ssh-agents").tab_index(0).checked(sshAgentAccessGranted(ssh))
          .h(34).px(9).flex_none().flex().items_center().gap(8).rounded(6).cursor_pointer().hover(s => s.bg(t.hover))
          .accessibility_label(accessLabel).tooltip(ssh.target + " · " + tr("Agents run locally. Codex gets network access for this session."))
          .on_change((checked, cx) => {
            if (!isCurrent()) return dismiss();
            setSshAgentAccess(active(), checked === true);
            cx.notify();
          })
          .child(h_flex().size(16).rounded(4).items_center().justify_center().border_1().border_color(t.dim)
            .when(sshAgentAccessGranted(ssh), box => box.bg(t.solid).text_color(t.solid_foreground).child(icon("check", 12))))
          .child(div().min_w(0).truncate().child(accessLabel))))
      .children(launchable.map((agent, index) => {
        const key = agent.key ?? agent.id, id = agentLaunchId(agent);
        const configurable = CONFIGURABLE_AGENTS.has(id);
        const summary = configurable ? describeAgentOptions(id, undefined, { includeDefaults: id === "codex" || id === "agy" }) : "";
        const glyph = id === "deepseek"
          ? svg(deepSeekIconPath).size(16).flex_none().text_color(deepSeekColor)
          : !agent.icon ? icon("terminal", 16) : agent.tint
            ? svg(agent.icon).size(16).flex_none().text_color(t.foreground) : image(agent.icon).size(16).flex_none();
        const launch = this.row(key, glyph, agent.name, (cx, event) => startAgent(agent, cx, event),
          index < 9 ? String(index + 1) : "", summary);
        const options = afterClose(() => openOptions(id, { fromLaunch: true, launchScope: menuScope,
          launcher: { id, name: agent.name, run: agent.run, argv: agent.argv } }));
        return h_flex().w_full().flex_none().items_center().gap(4)
          .child(div().min_w(0).flex_1().child(launch))
          .child(configurable ? iconButton(t, "options-" + id,
            agent.name + " · " + tr("Configure model, reasoning and permissions"), icon("settings", 14), options)
            : div().w(28).flex_none());
      }))
      .when(Boolean(this.failed || loading || !launchable.length), el => el.child(
        div().px(9).py(6).flex_none().text_size(12).text_color(t.dim).child(tr(this.failed
          ? "Could not check installed agents" : loading ? "Checking installed agents…" : "No installed agents found"))))
      .when(unavailable.length > 0, el => el
        .child(Button.new("unavailable").tab_index(0).w_full().justify_start().h(30).px(9).gap(6).flex_none().flex().items_center().rounded(6)
          .text_color(t.dim).text_size(11.5).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_e, cx) => { this.showMissing = !this.showMissing; cx.notify(); })
          .child(icon(this.showMissing ? "chevron-down" : "chevron-right", 12))
          .child(tr("Unavailable agents") + " · " + unavailable.length))
        .when(this.showMissing, row => row.child(div().px(12).pb(6).flex_none().text_size(12).text_color(t.muted)
          .child(unavailable.map(agent => agent.name).join(" · ")))))
      .child(separator())
      .child(this.row("space", icon("folder-plus", 16), tr("Open folder"), afterClose(() => run("herdr-ru-en.open-project"))))
      .when(Boolean(this.checkout), el => el
        .child(this.row("worktree", icon("branch", 16), tr("New worktree…"), afterClose(() => openWorktree(this.checkout, "new"))))
        .child(this.row("worktree-open", icon("git-branch", 16), tr("Open worktree…"), afterClose(() => openWorktree(this.checkout, "open")))))
      .when(canReplaceDeepSeekKey, el => el.child(this.row("deepseek-replace-key",
        div().w(16).text_center().text_color(t.muted).child("↻"), tr("Replace DeepSeek API key"), cx => {
          if (!isCurrent()) return dismiss();
          startPreset("deepseek", true, cx, dismiss);
        })));
  }
}
