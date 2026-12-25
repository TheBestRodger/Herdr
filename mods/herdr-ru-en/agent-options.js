import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { tr } from "./language.js";
import { choice, icon, iconButton } from "./workspace-ui.js";
import { activeSpace, launchMenuScope, openLaunchMenu, sshProject } from "./projects.js";
import { startAgent } from "./launchers.js";
import { contextProject, selectedFiles } from "./context-files.js";
import { openContextDialog } from "./context-panel.js";
import { codexWindowLabel, loadCodexModels, withCodexModels } from "./codex-models.js";
import { deepSeekModelSummary, loadDeepSeekModels, withDeepSeekModels } from "./deepseek-models.js";
import {
  AGENT_SCHEMAS, CONFIGURABLE_AGENTS, agentEffortsForModel, buildAgentArgs,
  defaultAgentOptions, getAgentOptions, hasCustomOptions, setAgentOptions,
} from "./agent-settings.js";

export * from "./agent-settings.js";
export { loadCodexModels, loadDeepSeekModels };

export default class AgentOptionsPopup {
  init(options, cx) {
    this.agentId = CONFIGURABLE_AGENTS.has(options?.agent) ? options.agent : "agy";
    this.overlay = options?.overlay;
    this.fromLaunch = options?.fromLaunch === true;
    this.launchScope = this.fromLaunch ? options.launchScope : undefined;
    this.launcher = this.fromLaunch && options.launcher?.id === this.agentId ? options.launcher : this.agentId;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  close() {
    this.handle?.release();
  }

  dismiss() {
    closeOverlay(this.overlay ?? props()?.overlay);
  }

  backToLaunch() {
    this.dismiss();
    openLaunchMenu();
  }

  render() {
    return withCodexModels(() => withDeepSeekModels(() => this.optionsView()));
  }

  optionsView() {
    const t = theme();
    const schema = AGENT_SCHEMAS[this.agentId];
    const opts = getAgentOptions(this.agentId);
    const custom = hasCustomOptions(this.agentId);
    const project = contextProject();
    const ssh = Boolean(sshProject(activeSpace()));
    const rawArgs = buildAgentArgs(this.agentId, opts, { ssh }) ?? [];
    const preview = (this.agentId === "deepseek" ? ["deepseek", ...rawArgs] : rawArgs).join(" ");

    const chip = (id, label, active, danger, onClick) => choice(t, id, tr(label), active, onClick, { danger });

    const section = (title, items, field) => v_flex().flex_none().gap(6)
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(tr(title)))
        .when(field === "model" && this.agentId === "codex" && !activeSpace()?.machine,
          row => row.child(chip("opt-codex-load", "Load CLI models", false, false, (_e, cx) => loadCodexModels(cx))))
        .when(field === "model" && this.agentId === "deepseek" && !activeSpace()?.machine,
          row => row.child(chip("opt-deepseek-load", "Load API models", false, false, (_e, cx) => loadDeepSeekModels(cx)))))
      .child(h_flex().flex_wrap().gap(5)
        .children(items.map(item =>
          chip(
            `opt-${this.agentId}-${field}-${item.id}`,
            item.label,
            opts[field] === item.id,
            Boolean(item.danger),
            (_e, cx) => { setAgentOptions(this.agentId, { [field]: item.id }); cx.notify(); }
          )
        )));

    return v_flex()
      .id("agent-options-popup")
      .size_full()
      .bg(t.popover ?? t.background)
      .text_color(t.foreground)
      .rounded(10)
      .border_1()
      .border_color(t.border)
      .overflow_hidden()
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.dismiss(); cx.stop_propagation(); }
      })
      .child(h_flex().h(42).flex_none().px(10).gap(7).items_center().border_b(1).border_color(t.border)
        .when(this.fromLaunch, el => el.child(
          iconButton(t, "opt-back-launch", tr("Back to launch"), icon("chevron-left"), () => this.backToLaunch())))
        .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(14).child(`${schema.name} · ${tr("Options")}`))
        .when(custom, el => el.child(
          Button.new("opt-reset").tab_index(0).h(26).px(8).rounded(5).text_size(12).text_color(t.muted)
            .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { setAgentOptions(this.agentId, defaultAgentOptions(this.agentId)); cx.notify(); })
            .child(tr("Reset"))))
        .child(iconButton(t, "opt-close", tr("Close"), icon("x"), () => this.dismiss())))
      // Body
      .child(v_flex().id("agent-options-body").flex_1().min_h(0).overflow_y_scrollbar().p(14).gap(14)
        .child(section("Model", schema.models, "model"))
        .child(section("Reasoning effort", agentEffortsForModel(this.agentId, opts.model), "effort"))
        .child(section("Permissions", schema.permissions, "permission"))
        .when(Boolean(project), el => el.child(
          Button.new("opt-context").tab_index(0).h(27).px(8).flex_none().items_center().rounded(6).border_1()
            .border_color(t.border).text_size(12).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click(() => { this.dismiss(); openContextDialog(project, this.agentId); })
            .child(tr("Agent context") + " · " + selectedFiles(project, this.agentId).length))))
      // Footer: preview + launch
      .child(v_flex().flex_none().p(12).gap(9).border_t(1).border_color(t.border).bg(t.chrome)
        .when(this.agentId === "codex", el => el.child(
          h_flex().items_center().justify_between().text_size(12)
            .child(div().text_color(t.muted).child(tr("Max context window")))
            .child(div().font_semibold().text_color(t.accent).child(codexWindowLabel(opts.model)))))
        .when(this.agentId === "deepseek", el => el.child(
          h_flex().items_center().justify_between().gap(8).text_size(12)
            .child(div().flex_none().text_color(t.muted).child(tr("API model")))
            .child(div().min_w(0).truncate().font_semibold().text_color(t.accent)
              .tooltip(deepSeekModelSummary(opts.model)).child(deepSeekModelSummary(opts.model)))))
        .child(div().w_full().truncate().text_ellipsis_middle().font_family("Cascadia Mono").text_size(11).text_color(t.dim).tooltip(preview).child(preview))
        .child(h_flex().gap(8).justify_end()
          .child(Button.new("opt-done").tab_index(0).h(28).px(12).flex().items_center().rounded(6).border_1().border_color(t.border)
            .bg(t.surface).text_size(12).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click(() => this.dismiss()).child(tr("Done")))
          .child(
            Button.new("opt-launch").tab_index(0).h(28).px(12).flex().items_center().rounded(6)
              .bg(t.solid).text_size(12).text_color(t.solid_foreground).font_medium().cursor_pointer()
              .on_click((_e, cx) => {
                if (this.launchScope && launchMenuScope() !== this.launchScope) return this.backToLaunch();
                startAgent(this.launcher, false, cx, () => this.dismiss());
              })
              .child(`${tr("Start")} ${schema.name}`)
          )));
  }
}
