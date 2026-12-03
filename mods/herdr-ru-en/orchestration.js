import { div } from "gpui-kit";
import { Button, h_flex, Textarea, TextareaState, v_flex } from "gpui-base";
import { appHome, closeOverlay, notify, openOverlay, readTextFile, shared, setShared, spaces, theme } from "herdr";
import {
  AGENT_SCHEMAS, agentEffortsForModel, agentOptionLabels, buildAgentArgs, defaultAgentOptions, getAgentOptions, normalizeAgentOptions,
} from "./agent-options.js";
import { language, tr } from "./language.js";
import { localDeepSeekArgs, machineDeepSeekArgs } from "./launchers.js";
import {
  agentPresets, inProject, openProjectTab, prepareAgentLaunchArgs, requireSshAgentAccess,
  sshAgentWorkspace, sshProject, sshProjectInstructions,
} from "./projects.js";
import { sshTarget } from "./ssh.js";

const preferencesKey = "herdr-customs.ru-en.orchestration";
const skillNames = {
  orchestration: "herdr-orchestration",
  implement: "herdr-developer",
  review: "herdr-reviewer",
  test: "herdr-tester",
};
const agents = Object.fromEntries(agentPresets.map(agent => [agent.id, agent]));
const modes = [
  { id: "review-first", label: "Review → Fix → Test" },
  { id: "implement-first", label: "Implement → Review → Test" },
];
const roleKeys = ["implement", "review", "test"];
const defaultPermission = {
  codex: { implement: "workspace", review: "read-only", test: "workspace" },
  agy: { implement: "accept-edits", review: "plan", test: "default" },
  deepseek: { implement: "acceptEdits", review: "plan", test: "default" },
  claude: { implement: "acceptEdits", review: "plan", test: "default" },
};

function roleDefaults(role, agentId) {
  const base = defaultAgentOptions(agentId);
  return normalizeAgentOptions(agentId, { permission: defaultPermission[agentId]?.[role] }, base);
}

function initialRoleOptions(role, agentId) {
  const globalOpts = getAgentOptions(agentId);
  return normalizeAgentOptions(agentId, { permission: defaultPermission[agentId]?.[role] }, globalOpts);
}

function loadRoleOptions(savedOptions) {
  const result = { implement: {}, review: {}, test: {} };
  if (!savedOptions || typeof savedOptions !== "object") return result;
  for (const role of roleKeys) {
    const byAgent = savedOptions[role];
    if (!byAgent || typeof byAgent !== "object") continue;
    for (const agentId of Object.keys(agents)) {
      const raw = byAgent[agentId];
      if (!raw || typeof raw !== "object") continue;
      result[role][agentId] = normalizeAgentOptions(agentId, raw, initialRoleOptions(role, agentId));
    }
  }
  return result;
}

function agentArgs(id, opts, { machine, ssh }) {
  const resolved = normalizeAgentOptions(id, opts);
  if (id === "deepseek") {
    return machine
      ? machineDeepSeekArgs(resolved, machine, { notifyOnError: false })
      : localDeepSeekArgs(resolved);
  }
  return buildAgentArgs(id, resolved, { ssh });
}

function previewArgs(id, opts, { ssh }) {
  const args = buildAgentArgs(id, normalizeAgentOptions(id, opts), { ssh }) ?? [];
  return id === "deepseek" ? ["deepseek", ...args].join(" ") : args.join(" ");
}

export function openOrchestration(cx) {
  inProject(cx, ({ space, folder }) => {
    const ssh = sshProject(space);
    if (!requireSshAgentAccess(ssh, tr("Orchestration"))) return;
    const projectFolder = ssh?.folder ?? folder;
    if (!projectFolder) {
      notify({ title: tr("Orchestration"), body: tr("Orchestration needs a project folder.") });
      return;
    }
    openOverlay({
      mod: "herdr-ru-en", kind: "dialog", width: 660, height: 560,
      props: { part: "orchestration", space: space?.id, folder: projectFolder,
        machine: space?.machine ?? null, target: ssh?.target ?? null },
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
    const { machine = null, target = null, folder } = options;
    this.draftKey = preferencesKey + ".draft." + JSON.stringify([machine, target, folder]);
    this.savedDraft = shared(this.draftKey) ?? "";
    const saved = shared(preferencesKey) ?? {};
    this.mode = modes.some(mode => mode.id === saved.mode) ? saved.mode : modes[0].id;
    this.roles = {
      implement: Object.hasOwn(agents, saved.implement) ? saved.implement : "codex",
      review: Object.hasOwn(agents, saved.review) ? saved.review : "agy",
      test: saved.test === "" || Object.hasOwn(agents, saved.test) ? saved.test : "codex",
    };
    this.roleOptions = loadRoleOptions(saved.options);
    this.expandedRole = null;
    this.preferencesDirty = false;
    this.task = TextareaState.new({ placeholder: tr("Describe the task, files in scope, and how to verify the result."),
      value: this.savedDraft, rows: 4 });
    this.task.on("change", (_event, task) => task.notify());
    this.task.focus();
  }

  close() {
    this.closed = true;
    this.saveDraft(this.task.value());
    this.savePreferences();
    this.task.release();
  }

  saveDraft(task) {
    if (task === this.savedDraft) return;
    setShared(this.draftKey, task);
    this.savedDraft = task;
  }

  serializedOptions() {
    const options = {};
    for (const role of roleKeys) {
      if (Object.keys(this.roleOptions[role]).length) {
        options[role] = Object.fromEntries(
          Object.entries(this.roleOptions[role]).map(([id, opts]) => [id, { ...opts }]),
        );
      }
    }
    return options;
  }

  savePreferences(force = false, mode = this.mode, roles = this.roles, options = this.serializedOptions()) {
    if (!force && !this.preferencesDirty) return;
    setShared(preferencesKey, { mode, ...roles, options });
    this.preferencesDirty = false;
  }

  optionsFor(role, agentId) {
    if (!agentId) return null;
    const saved = this.roleOptions[role]?.[agentId];
    return normalizeAgentOptions(agentId, saved, initialRoleOptions(role, agentId));
  }

  hasCustomRoleOptions(role, agentId) {
    if (!agentId) return false;
    const cur = this.optionsFor(role, agentId);
    const def = roleDefaults(role, agentId);
    return cur.model !== def.model || cur.effort !== def.effort || cur.permission !== def.permission;
  }

  selectRoleAgent(role, agentId, cx) {
    if (this.roles[role] === agentId) return;
    this.roles[role] = agentId;
    if (!agentId && this.expandedRole === role) this.expandedRole = null;
    this.preferencesDirty = true;
    cx.notify();
  }

  toggleRole(role, cx) {
    this.expandedRole = this.expandedRole === role ? null : role;
    cx.notify();
  }

  setRoleOption(role, agentId, field, value, cx) {
    const cur = this.optionsFor(role, agentId);
    if (!cur || cur[field] === value) return;
    this.roleOptions[role][agentId] = normalizeAgentOptions(
      agentId,
      { ...cur, [field]: value },
      roleDefaults(role, agentId),
    );
    this.preferencesDirty = true;
    cx.notify();
  }

  resetRoleOptions(role, agentId, cx) {
    const def = roleDefaults(role, agentId);
    const init = initialRoleOptions(role, agentId);
    if (def.model === init.model && def.effort === init.effort && def.permission === init.permission) {
      delete this.roleOptions[role][agentId];
    } else {
      this.roleOptions[role][agentId] = def;
    }
    this.preferencesDirty = true;
    cx.notify();
  }

  launch(cx) {
    const task = this.task.value();
    if (!task.trim() || this.launching) return;
    const roles = { ...this.roles };
    const mode = this.mode;
    const savedOptionsSnapshot = this.serializedOptions();
    const roleOpts = {
      implement: this.optionsFor("implement", roles.implement),
      review: this.optionsFor("review", roles.review),
      test: roles.test ? this.optionsFor("test", roles.test) : null,
    };
    this.launching = true;
    this.error = "";
    cx.notify();

    cx.spawn(async taskCx => {
      try {
        if (this.closed) return;
        this.saveDraft(task);
        const { implement, review, test } = roles;
        const { folder, overlay, space: spaceId, machine = null, target = null } = this.project;
        const remote = Boolean(machine);
        const launchMode = { machine, ssh: Boolean(target) };
        const required = ["orchestration", "implement", "review", ...(test ? ["test"] : [])];
        const skillsRoot = appHome() + "/mods/herdr-ru-en/skills/";
        const skills = Object.fromEntries(required.map(role => [role, skillsRoot + skillNames[role] + "/SKILL.md"]));
        const content = Object.fromEntries(await Promise.all(required.map(async role =>
          [role, (await readTextFile(skills[role]))?.trim()])));
        if (this.closed) return;
        const missing = required.filter(role => !content[role]);
        if (missing.length) {
          this.error = tr("Run the layout installer to restore these skills.") + " " + missing.map(role => skillNames[role]).join(", ");
          return;
        }
        const helper = async (id, role) => ({
          id, argv: await agentArgs(id, roleOpts[role], launchMode),
          ...(remote ? { skillText: content[role] } : { skill: skills[role] }),
        });
        const [lead, reviewer, tester] = await Promise.all([
          agentArgs(implement, roleOpts.implement, launchMode),
          helper(review, "review"),
          test ? helper(test, "test") : null,
        ]);
        if (this.closed) return;
        const cwd = target ? await sshAgentWorkspace(spaceId) : folder;
        if (this.closed) return;
        const space = spaces().find(space => space.id === spaceId);
        const ssh = sshProject(space);
        if (spaceId && (!space || (space.machine ?? null) !== machine ||
            (ssh?.target ?? null) !== target || (ssh && ssh.folder !== folder))) {
          this.error = tr("The project is no longer open.");
          return;
        }
        if (ssh && ssh.allowAgentSsh !== true) {
          this.error = tr("Allow agent SSH access in this project.");
          return;
        }
        const plan = {
          mode, task, folder: cwd, language: language(), implementer: implement, reviewer, tester,
          ...(remote ? { server: machine, orchestrationSkill: content.orchestration, developerSkill: content.implement } : {}),
          ...(ssh ? { ssh: { target: sshTarget(target), directory: folder } } : {}),
        };
        const instruction = remote
          ? "You are running on the project server. Apply orchestrationSkill and developerSkill from the run configuration. " +
            "Run all roles and project operations on this server in the specified folder. The server label is for display. "
          : "Read the Herdr orchestration skill at " + JSON.stringify(skills.orchestration) +
          " and the developer skill at " + JSON.stringify(skills.implement) +
          " before acting as the implementer and coordinator. ";
        const sshContext = ssh ? sshProjectInstructions(ssh) + " " : "";
        const prompt = instruction + sshContext + "Use the role assignments from this form. " +
          "The task field is the user's request. Run configuration: " + JSON.stringify(plan);
        const name = tr("Orchestration") + " · " + agents[implement].name;
        const launchArgv = await prepareAgentLaunchArgs(implement, lead, prompt, { local: !remote });
        openProjectTab({ space, folder: cwd }, { name, argv: launchArgv });
        this.savePreferences(true, mode, roles, savedOptionsSnapshot);
        closeOverlay(overlay);
      } catch (error) {
        this.error = String(error);
      } finally {
        this.launching = false;
        if (!this.closed) taskCx.notify();
      }
    });
  }

  optionGroup(role, agentId, title, items, field, opts) {
    const t = theme();
    return v_flex().flex_none().gap(5)
      .child(div().text_size(11).font_medium().text_color(t.muted).child(tr(title)))
      .child(h_flex().flex_wrap().gap(5)
        .children(items.map(item => {
          const active = opts[field] === item.id;
          const danger = Boolean(item.danger);
          const activeBg = danger ? t.ansi1 + "28" : t.selected;
          const activeBorder = danger ? t.ansi1 : t.accent;
          const activeFg = danger ? t.ansi1 : t.foreground;
          return Button.new(`orch-${role}-${agentId}-${field}-${item.id}`).tab_index(0)
            .h(25).px(8).flex_none().items_center().justify_center().rounded(6).border_1()
            .border_color(active ? activeBorder : t.border)
            .bg(active ? activeBg : t.surface)
            .text_size(11.5).text_color(active ? activeFg : t.muted).cursor_pointer()
            .hover(s => s.bg(active ? activeBg : t.hover).text_color(danger ? t.ansi1 : t.foreground))
            .on_click((_e, cx) => this.setRoleOption(role, agentId, field, item.id, cx))
            .child(tr(item.label));
        })));
  }

  roleSection(role, label) {
    const t = theme();
    const agentId = this.roles[role];
    const choices = role === "test" ? [...agentPresets, { id: "", name: tr("No tester") }] : agentPresets;
    const expanded = Boolean(agentId) && this.expandedRole === role;
    const schema = agentId ? AGENT_SCHEMAS[agentId] : null;
    const opts = agentId ? this.optionsFor(role, agentId) : null;
    const labels = agentId ? agentOptionLabels(agentId, opts) : null;
    const defaults = agentId ? roleDefaults(role, agentId) : null;
    const custom = agentId ? this.hasCustomRoleOptions(role, agentId) : false;
    const ssh = Boolean(this.project.target);
    const preview = agentId ? previewArgs(agentId, opts, { ssh }) : "";

    const summaryPill = (caption, value, { accent = false, danger = false } = {}) =>
      h_flex().h(22).px(7).gap(4).flex_none().items_center().rounded(5).border_1()
        .border_color(danger ? t.ansi1 : accent ? t.accent : t.border)
        .bg(danger ? t.ansi1 + "22" : accent ? t.selected : t.surface)
        .text_size(11)
        .child(div().text_color(danger ? t.ansi1 : t.dim).child(caption + ":"))
        .child(div().font_medium().text_color(danger ? t.ansi1 : t.foreground).child(value));

    return v_flex().flex_none().p(10).gap(7).rounded(8).border_1()
      .border_color(expanded ? t.accent : t.border).bg(t.raised)
      .child(h_flex().flex_none().items_center().gap(6)
        .child(div().w(96).flex_none().text_size(12).font_medium().text_color(t.muted)
          .tooltip(skillNames[role]).child(tr(label)))
        .child(h_flex().flex_1().min_w(0).flex_wrap().items_center().gap(6)
          .children(choices.map(({ id, name }) => chip(role + "-" + id, name, agentId === id,
            (_e, cx) => this.selectRoleAgent(role, id, cx))))))
      .when(Boolean(agentId && schema && labels), el => el.child(
        Button.new(`orch-toggle-${role}`).tab_index(0).w_full().px(4).py(3).rounded(6)
          .flex().items_center().gap(6).cursor_pointer().hover(s => s.bg(t.hover))
          .tooltip(tr("Configure model, reasoning and permissions"))
          .accessibility_label(`${tr(label)} · ${tr("Configure model, reasoning and permissions")}`)
          .on_click((_e, cx) => this.toggleRole(role, cx))
          .child(h_flex().flex_1().min_w(0).flex_wrap().items_center().gap(5)
            .child(summaryPill(tr("Model"), tr(labels.model.label), { accent: opts.model !== defaults.model }))
            .child(summaryPill(tr("Reasoning"), tr(labels.effort.label), { accent: opts.effort !== defaults.effort }))
            .child(summaryPill(tr("Permissions"), tr(labels.permission.label), {
              accent: opts.permission !== defaults.permission,
              danger: Boolean(labels.permission.danger),
            })))
          .child(div().flex_none().px(3).text_size(11).text_color(expanded ? t.accent : t.dim)
            .child(expanded ? "▴" : "▾")),
      ))
      .when(expanded && Boolean(schema), el => el.child(
        v_flex().flex_none().pt(8).gap(9).border_t(1).border_color(t.border)
          .child(this.optionGroup(role, agentId, "Model", schema.models, "model", opts))
          .child(this.optionGroup(role, agentId, "Reasoning effort", agentEffortsForModel(agentId, opts.model), "effort", opts))
          .child(this.optionGroup(role, agentId, "Permissions", schema.permissions, "permission", opts))
          .child(h_flex().flex_none().items_center().gap(8).pt(2)
            .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim)
              .tooltip(preview).child(preview))
            .when(custom, el => el.child(
              Button.new(`orch-reset-${role}`).tab_index(0).h(22).px(8).flex_none()
                .items_center().justify_center().rounded(5).border_1().border_color(t.border)
                .bg(t.surface).text_size(11).text_color(t.muted).cursor_pointer()
                .hover(s => s.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => this.resetRoleOptions(role, agentId, cx))
                .child(tr("Reset")),
            ))),
      ));
  }

  render() {
    const t = theme();
    const ready = Boolean(this.task.value().trim()) && !this.launching;
    const location = [this.project.machine ?? this.project.target, this.project.folder].filter(Boolean).join(" · ");
    return v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "enter" && (e.modifiers.control || e.modifiers.platform)) {
          cx.stop_propagation();
          this.launch(cx);
        }
      })
      .child(v_flex().id("orchestration-body").flex_1().min_h(0).overflow_y_scrollbar().p(16).gap(10)
        .child(div().text_size(18).font_medium().child(tr("Orchestration")))
        .child(div().truncate().text_size(11).text_color(t.muted).tooltip(location).child(location))
        .child(h_flex().flex_none().flex_wrap().gap(6).children(modes.map(({ id, label }) => chip(id, tr(label), this.mode === id,
          (_e, cx) => { if (this.mode === id) return; this.mode = id; this.preferencesDirty = true; cx.notify(); }))))
        .child(this.roleSection("implement", "Implementer"))
        .child(this.roleSection("review", "Reviewer"))
        .child(this.roleSection("test", "Tester"))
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
