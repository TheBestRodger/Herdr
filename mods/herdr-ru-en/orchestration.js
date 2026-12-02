import { div } from "gpui-kit";
import { Button, h_flex, Textarea, TextareaState, v_flex } from "gpui-base";
import { appHome, closeOverlay, notify, openOverlay, readTextFile, shared, setShared, spaces, theme } from "herdr";
import { buildAgentArgs, getAgentOptions } from "./agent-options.js";
import { language, tr } from "./language.js";
import { localDeepSeekArgs } from "./launchers.js";
import { agentPresets, inProject, openProjectTab, sshProject } from "./projects.js";

const preferencesKey = "herdr-customs.ru-en.orchestration";
const skillPath = "/mods/herdr-ru-en/skills/herdr-orchestration/SKILL.md";
const agents = Object.fromEntries(agentPresets.map(agent => [agent.id, agent]));
const modes = [
  { id: "review-first", label: "Review → Fix → Test" },
  { id: "implement-first", label: "Implement → Review → Test" },
];
const permission = {
  codex: { implement: "workspace", review: "read-only", test: "workspace" },
  agy: { implement: "accept-edits", review: "plan", test: "default" },
  deepseek: { implement: "acceptEdits", review: "plan", test: "default" },
  claude: { implement: "acceptEdits", review: "plan", test: "default" },
};

function agentArgs(id, role) {
  const opts = { ...getAgentOptions(id), permission: permission[id][role] };
  if (id === "deepseek") return localDeepSeekArgs(opts);
  if (id === "claude") return ["claude", "--permission-mode", opts.permission];
  return buildAgentArgs(id, opts);
}

function withPrompt(id, argv, prompt) {
  if (id === "agy") return [...argv, "--prompt-interactive", prompt];
  if (id === "deepseek") return [...argv, ...(argv[0] === "bash" ? [] : ["-InitialPrompt"]), prompt];
  return [...argv, "--", prompt];
}

export function openOrchestration(cx) {
  inProject(cx, ({ space, folder }) => {
    if (!folder || space?.machine || sshProject(space)) {
      notify({ title: tr("Orchestration"), body: tr("Orchestration needs a local project folder.") });
      return;
    }
    openOverlay({
      mod: "herdr-ru-en", kind: "dialog", width: 548, height: 414,
      props: { part: "orchestration", space: space?.id, folder },
    });
  });
}

function chip(id, label, active, onClick) {
  const t = theme();
  return Button.new(id).tab_index(0).h(27).px(8).flex_none()
    .items_center().justify_center().rounded(6).border_1()
    .border_color(active ? t.accent : t.border).bg(active ? t.selected : t.surface)
    .text_size(12).text_color(t.foreground).cursor_pointer().hover(style => style.bg(t.hover))
    .on_click(onClick).child(label);
}

export default class Orchestration {
  init(options) {
    this.project = options;
    const saved = shared(preferencesKey) ?? {};
    this.mode = modes.some(mode => mode.id === saved.mode) ? saved.mode : modes[0].id;
    this.roles = {
      implement: Object.hasOwn(agents, saved.implement) ? saved.implement : "codex",
      review: Object.hasOwn(agents, saved.review) ? saved.review : "agy",
      test: saved.test === "" || Object.hasOwn(agents, saved.test) ? saved.test : "codex",
    };
    this.task = TextareaState.new({ placeholder: tr("Describe the task, files in scope, and how to verify the result."), rows: 4 });
    this.task.on("change", (_event, task) => task.notify());
    this.task.focus();
  }

  close() {
    this.closed = true;
    this.task.release();
  }

  launch(cx) {
    const task = this.task.value().trim();
    if (!task || this.launching) return;
    const roles = { ...this.roles };
    const mode = this.mode;
    this.launching = true;
    this.error = "";
    cx.notify();

    cx.spawn(async taskCx => {
      try {
        const path = appHome() + skillPath;
        const skill = await readTextFile(path);
        if (this.closed) return;
        if (!skill) {
          this.error = tr("The orchestration skill is missing. Run the layout installer again.");
          return;
        }
        const { folder, overlay } = this.project;
        const space = spaces().find(space => space.id === this.project.space);
        if (this.project.space && !space) {
          this.error = tr("The project is no longer open.");
          return;
        }
        const { implement, review, test } = roles;
        const helper = (id, role) => ({ id, argv: agentArgs(id, role) });
        const plan = {
          mode, task, folder, language: language(), implementer: implement,
          reviewer: helper(review, "review"),
          tester: test ? helper(test, "test") : null,
        };
        const prompt = "Read the Herdr orchestration skill at " + JSON.stringify(path) +
          " and carry it out as the implementer and coordinator. Use the role assignments from this form. " +
          "The task field is the user's request. Run configuration: " + JSON.stringify(plan);
        openProjectTab({ space, folder }, {
          name: tr("Orchestration") + " · " + agents[implement].name,
          argv: withPrompt(implement, agentArgs(implement, "implement"), prompt),
        });
        setShared(preferencesKey, { mode, ...roles });
        closeOverlay(overlay);
      } catch (error) {
        this.error = String(error);
      } finally {
        this.launching = false;
        if (!this.closed) taskCx.notify();
      }
    });
  }

  roleRow(role, label) {
    const t = theme();
    const choices = role === "test" ? [...agentPresets, { id: "", name: tr("No tester") }] : agentPresets;
    return h_flex().flex_none().items_center().gap(6)
      .child(div().w(102).flex_none().text_size(12).font_medium().text_color(t.muted).child(tr(label)))
      .children(choices.map(({ id, name }) => chip(role + "-" + id, name, this.roles[role] === id,
        (_e, cx) => { this.roles[role] = id; cx.notify(); })));
  }

  render() {
    const t = theme();
    const ready = Boolean(this.task.value().trim()) && !this.launching;
    return v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .child(v_flex().flex_1().min_h(0).overflow_y_scroll().p(16).gap(10)
        .child(div().text_size(18).font_medium().child(tr("Orchestration")))
        .child(div().truncate().text_size(11).text_color(t.muted).tooltip(this.project.folder ?? "").child(this.project.folder ?? ""))
        .child(h_flex().flex_none().gap(6).children(modes.map(({ id, label }) => chip(id, tr(label), this.mode === id,
          (_e, cx) => { this.mode = id; cx.notify(); }))))
        .child(this.roleRow("implement", "Implementer"))
        .child(this.roleRow("review", "Reviewer"))
        .child(this.roleRow("test", "Tester"))
        .child(div().text_size(12).font_medium().child(tr("Task")))
        .child(Textarea.new(this.task).w_full().h(90).px(9).py(7).flex_none()
          .rounded(6).border_1().border_color(t.input).bg(t.surface).text_size(13).accessibility_label(tr("Task")))
        .when(Boolean(this.error), el => el.child(div().text_size(12).text_color(t.blocked).child(this.error))))
      .child(h_flex().flex_none().items_center().justify_end().px(16).py(10).gap(8).border_t(1).border_color(t.border)
        .child(chip("cancel-orchestration", tr("Cancel"), false, () => closeOverlay(this.project.overlay)))
        .child(Button.new("run-orchestration").tab_index(0).h(28).px(12).items_center().justify_center().rounded(6)
          .bg(ready ? t.solid : t.surface).text_color(ready ? t.solid_foreground : t.dim).text_size(12).font_medium()
          .when(ready, el => el.cursor_pointer()).on_click((_e, cx) => this.launch(cx)).child(tr("Run team"))));
  }
}
