import { div } from "gpui-kit";
import { Button, h_flex, Input, InputState, v_flex } from "gpui-base";
import { theme } from "herdr";
import { agentOptionLabels } from "./agent-settings.js";
import { isRoleSkill, selectedFiles } from "./context-files.js";
import { tr } from "./language.js";
import { dragMarker } from "./pipeline-window.js";
import { agents, modes, reviewFocuses, reviewOnlyHint, savedPipelines, savePipeline, strategyFor, templates } from "./pipelines.js";

export function chip(id, label, active, onClick, accessibleLabel = label) {
  const t = theme();
  return Button.new(id).tab_index(0).h(27).px(8).flex_none()
    .items_center().justify_center().rounded(6).border_1()
    .border_color(active ? t.accent : t.border).bg(active ? t.selected : t.surface)
    .text_size(12).text_color(t.foreground).cursor_pointer().hover(style => style.bg(t.hover))
    .accessibility_label(accessibleLabel).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(onClick).child(label);
}

function description({ mode, implement, reviewStages, test, reviewStrategy }) {
  const name = id => typeof id === "string" && Object.hasOwn(agents, id) ? agents[id].name : "—";
  const reviewers = Array.isArray(reviewStages) ? reviewStages.map(stage => name(stage?.agent)) : [];
  if (mode === "review-only") return tr("Review only") + " · " + reviewers.join(" + ");
  const strategy = strategyFor({ reviewStages, reviewStrategy });
  return [tr(strategy.label), name(implement), reviewers.join(strategy.id === "sequential" ? " → " : " + "),
    test ? name(test) : tr("No tester")].join(" · ");
}

export class PipelineLibrary {
  constructor(team, done) {
    this.team = team;
    this.done = done;
    this.name = InputState.new({ placeholder: tr("Pipeline name") });
    this.name.on("change", (_event, cx) => { this.confirm = null; cx.notify(); });
    this.name.on("submit", (_event, cx) => this.save(cx));
    this.name.focus();
  }

  close() {
    this.name.release();
  }

  save(cx) {
    const name = this.name.value().trim();
    if (!name || name.length > 60) return;
    if (this.confirm?.replace !== name && savedPipelines().some(entry => entry.name === name)) {
      this.confirm = { replace: name };
      cx.notify();
      return;
    }
    savePipeline(name, this.team);
    this.confirm = null;
    this.name.set_value("");
    cx.notify();
  }

  render() {
    const t = theme(), entries = savedPipelines(), name = this.name.value().trim();
    const row = (id, title, detail, settings) => Button.new("pipeline-" + id).tab_index(0)
      .flex_1().min_w(0).h(51).px(10).justify_center().rounded(7).border_1().border_color(t.border)
      .bg(t.raised).hover(style => style.bg(t.hover)).cursor_pointer().accessibility_label(title + " · " + detail)
      .on_click((_e, cx) => this.done(settings, cx))
      .child(v_flex().w_full().gap(2)
        .child(div().truncate().text_size(13).font_medium().tooltip(title).child(title))
        .child(div().truncate().text_size(11.5).text_color(t.muted).tooltip(detail).child(detail)));
    const heading = label => div().flex_none().pt(5).text_size(12).font_medium().text_color(t.muted).child(tr(label));
    const replace = this.confirm?.replace === name;
    return v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground).p(16).gap(9)
      .child(h_flex().flex_none().items_center().gap(8).cursor_grab()
        .child(dragMarker())
        .child(div().flex_1().min_w(0).truncate().text_size(18).font_medium().child(tr("Pipelines")))
        .when(Boolean(this.team.previous), el => el.child(chip("pipeline-undo", tr("Undo selection"), false,
          (_e, cx) => this.done(this.team.previous, cx))))
        .child(chip("pipeline-back", tr("Back"), false, (_e, cx) => this.done(null, cx))))
      .child(div().text_size(12).text_color(t.muted).child(tr("Save the current team for any project. Tasks and context files stay in the project.")))
      .child(h_flex().id("pipeline-name-row").flex_none().items_center().gap(6)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(Input.new(this.name).flex_1().min_w(0).h(30).px(8).rounded(6).border_1().border_color(t.input)
          .bg(t.surface).text_size(13).accessibility_label(tr("Pipeline name")))
        .child(chip("pipeline-save", tr(replace ? "Confirm replacement" : "Save team"), Boolean(name && name.length <= 60),
          (_e, cx) => this.save(cx))))
      .when(name.length > 60, el => el.child(div().text_size(12).text_color(t.blocked).child(tr("Use up to 60 characters."))))
      .child(v_flex().id("pipeline-list").flex_1().min_h(0).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .overflow_y_scrollbar().gap(6)
        .when(entries.length > 0, el => el.child(heading("My pipelines")))
        .children(entries.map(({ name, settings }, index) => {
          const deleting = this.confirm?.remove === name;
          return h_flex().flex_none().items_center().gap(6)
            .child(row("saved-" + index, name, description(settings), settings))
            .child(chip("pipeline-remove-" + index, tr(deleting ? "Confirm deletion" : "Delete"), deleting, (_e, cx) => {
              if (deleting) savePipeline(name, null);
              this.confirm = deleting ? null : { remove: name };
              cx.notify();
            }, tr("Delete") + " · " + name));
        }))
        .child(heading("Templates"))
        .children(templates.map(({ id, title, description, settings }) => h_flex().flex_none()
          .child(row(id, tr(title), tr(description), settings)))));
  }
}

function cliStatus(id, programs, machine) {
  const installed = key => programs.some(item => item.key === key && item.installed);
  if (id === "deepseek") {
    if (machine && programs.some(item => item.key === id && item.installed && Array.isArray(item.run) && item.run.length)) {
      return "Server launcher controls model and permissions";
    }
    return installed("claude") ? "Via Claude Code" : "CLI not detected";
  }
  return installed(id) || (id === "agy" && installed("antigravity")) ? "CLI detected" : "CLI not detected";
}

export function planView(team, roles) {
  const t = theme(), { project, checkingAgents, programs } = team;
  const strategy = strategyFor(team);
  const mode = modes.find(item => item.id === team.mode);
  return v_flex().id("pipeline-plan").flex_1().min_h(0).overflow_y_scrollbar().mode("always").px(16).pb(8).gap(6)
    .child(div().flex_none().text_size(13).font_medium().child([tr(team.managed ? "Herdr · live" : "Lead agent"),
      tr(team.tester.agent || !mode.noTest ? mode.label : mode.noTest), tr(strategy.label)].join(" · ")))
    .when(strategy.id === "consensus", el => el.child(div().flex_none().text_size(12).text_color(t.foreground)
      .child(tr(team.mode === "review-only" ? reviewOnlyHint
        : team.managed ? "Reviewers revisit disputes once. You decide which remaining changes to accept."
        : "Reviewers compare findings and revisit disputes once. Unresolved items stay in the report."))))
    .child(div().flex_none().text_size(11.5).text_color(t.muted)
      .child(tr(checkingAgents ? "Checking installed agents…" : !programs ? "Could not check installed agents"
        : "Herdr checks CLI installation only. Account and model access may vary.")))
    .children(roles.map(({ role, id, stage, options, round, focus, skills }) => {
      const labels = agentOptionLabels(id, options);
      const label = [tr(role) + (round ? " " + round : ""), agents[id].name,
        round && tr(reviewFocuses.find(item => item.id === focus).label)].filter(Boolean).join(" · ");
      const files = [...skills, ...selectedFiles(project, id).filter(file => !isRoleSkill(file))
        .map(file => file.path)].join(" · ");
      const status = !checkingAgents && programs && cliStatus(id, programs, project.machine);
      const native = status === "Server launcher controls model and permissions";
      const editable = !native && team.mode === "review-only";
      return v_flex().flex_none().gap(3).px(9).py(7).rounded(7).border_1().border_color(t.border).bg(t.raised)
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().tooltip(label).child(label))
          .when(Boolean(status), el => el.child(div().text_size(11)
            .text_color(native || status === "CLI not detected" ? t.blocked : t.muted).child(tr(status)))))
        .child(h_flex().items_center().gap(10)
          .when(!native, el => el.child(div().flex_none().text_size(12).text_color(!editable && labels.permission.danger ? t.ansi1 : t.foreground)
            .child([tr(labels.model.label), tr(labels.effort.label), ...(!editable ? [tr(labels.permission.label)] : [])].join(" · "))))
          .child(div().flex_1().min_w(0).truncate().text_right().text_size(11).text_color(t.muted).tooltip(files).child(files)))
        .when(editable, el => el.child(team.permissionGroup("review", team.reviewStages[round - 1], stage, options.permission)));
    }));
}
