import { div } from "gpui-kit";
import { Button, h_flex, Textarea, TextareaState, v_flex } from "gpui-base";
import { closeOverlay, notify, openOverlay, readTextFile, shared, setShared, spaces, theme } from "herdr";
import {
  bundledFile, bundledPath, checkLaunchProject, contextSelection, newContextRun, recordContext, resolveContext, roleSkills, selectedFiles, uniqueFiles,
} from "./context-files.js";
import { openContextDialog } from "./context-panel.js";
import {
  AGENT_SCHEMAS, agentEffortsForModel, agentOptionLabels, buildAgentArgs, defaultAgentOptions, getAgentOptions, normalizeAgentOptions,
} from "./agent-options.js";
import { language, tr } from "./language.js";
import { localDeepSeekArgs, resolveMachineDeepSeekLauncher } from "./launchers.js";
import {
  agentPresets, inProject, openAgentTab, requireSshAgentAccess,
  sshAgentWorkspace, sshProject, sshProjectInstructions,
} from "./projects.js";
import { sshTarget } from "./ssh.js";

const preferencesKey = "herdr-customs.ru-en.orchestration";
const agents = Object.fromEntries(agentPresets.map(agent => [agent.id, agent]));
const modes = [
  { id: "review-first", label: "Review → Fix → Test" },
  { id: "implement-first", label: "Implement → Review → Test" },
];
export const MAX_REVIEW_ROUNDS = 10;
const reviewRoundCounts = Array.from({ length: MAX_REVIEW_ROUNDS }, (_, index) => index + 1);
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

function loadAgentOptionsMap(role, byAgent) {
  const result = {};
  if (!byAgent || typeof byAgent !== "object") return result;
  for (const agentId of Object.keys(agents)) {
    const raw = byAgent[agentId];
    if (!raw || typeof raw !== "object") continue;
    result[agentId] = normalizeAgentOptions(agentId, raw, initialRoleOptions(role, agentId));
  }
  return result;
}

function serializeAgentOptionsMap(byAgent) {
  return Object.fromEntries(
    Object.entries(byAgent ?? {}).map(([id, opts]) => [id, { ...opts }]),
  );
}

function selectedOptions(role, { agent, options }) {
  return agent ? normalizeAgentOptions(agent, options[agent], initialRoleOptions(role, agent)) : null;
}

function knownAgent(id) {
  return typeof id === "string" && Object.hasOwn(agents, id);
}

function loadReviewStages(saved) {
  const stages = [];
  if (Array.isArray(saved?.reviewStages)) {
    for (const rawStage of saved.reviewStages) {
      if (stages.length >= MAX_REVIEW_ROUNDS) break;
      if (!rawStage || typeof rawStage !== "object" || Array.isArray(rawStage)) continue;
      const agent = knownAgent(rawStage.agent) ? rawStage.agent : "agy";
      stages.push({ agent, options: loadAgentOptionsMap("review", rawStage.options) });
    }
  }
  if (stages.length) return stages;
  const legacyAgent = knownAgent(saved?.review) ? saved.review : "agy";
  return [{ agent: legacyAgent, options: loadAgentOptionsMap("review", saved?.options?.review) }];
}

function cloneReviewStage(stage) {
  return {
    agent: stage.agent,
    options: serializeAgentOptionsMap(stage.options),
  };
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
      mod: "herdr-ru-en", kind: "dialog", width: 660, height: 620,
      props: { part: "orchestration", space: space?.id, folder: projectFolder,
        machine: space?.machine ?? null, target: ssh?.target ?? null },
    });
  });
}

function chip(id, label, active, onClick, accessibleLabel = label) {
  const t = theme();
  return Button.new(id).tab_index(0).h(27).px(8).flex_none()
    .items_center().justify_center().rounded(6).border_1()
    .border_color(active ? t.accent : t.border).bg(active ? t.selected : t.surface)
    .text_size(12).text_color(t.foreground).cursor_pointer().hover(style => style.bg(t.hover))
    .accessibility_label(accessibleLabel).on_click(onClick).child(label);
}

export default class Orchestration {
  init(options) {
    this.project = options;
    const { machine = null, target = null, folder } = options;
    this.draftKey = preferencesKey + ".draft." + JSON.stringify([machine, target, folder]);
    this.savedDraft = shared(this.draftKey) ?? "";
    const saved = shared(preferencesKey) ?? {};
    this.mode = modes.some(mode => mode.id === saved.mode) ? saved.mode : modes[0].id;
    this.implementer = {
      agent: knownAgent(saved.implement) ? saved.implement : "codex",
      options: loadAgentOptionsMap("implement", saved.options?.implement),
    };
    this.reviewStages = loadReviewStages(saved);
    this.tester = {
      agent: saved.test === "" || knownAgent(saved.test) ? saved.test : "codex",
      options: loadAgentOptionsMap("test", saved.options?.test),
    };
    this.expandedRole = null;
    this.preferencesDirty = false;
    this.task = TextareaState.new({ placeholder: tr("Describe the task, files in scope, and how to verify the result."),
      value: this.savedDraft });
    this.task.set_auto_grow(4, 8);
    this.task.on("change", (_event, task) => task.notify());
    this.task.on("focus", (_event, cx) => { this.taskFocused = true; cx.notify(); });
    this.task.on("blur", (_event, cx) => { this.taskFocused = false; cx.notify(); });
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

  preferences() {
    return {
      mode: this.mode, implement: this.implementer.agent, test: this.tester.agent,
      options: {
        implement: serializeAgentOptionsMap(this.implementer.options),
        test: serializeAgentOptionsMap(this.tester.options),
      },
      reviewStages: this.reviewStages.map(cloneReviewStage),
    };
  }

  savePreferences(snapshot) {
    if (!snapshot && !this.preferencesDirty) return;
    setShared(preferencesKey, snapshot ?? this.preferences());
    this.preferencesDirty = false;
  }

  setReviewRounds(count, cx) {
    if (!reviewRoundCounts.includes(count) || count === this.reviewStages.length) return;
    const removed = this.reviewStages.splice(count);
    if (removed.includes(this.expandedRole)) this.expandedRole = null;
    while (this.reviewStages.length < count) {
      this.reviewStages.push(cloneReviewStage(this.reviewStages.at(-1)));
    }
    this.preferencesDirty = true;
    cx.notify();
  }

  removeReviewStage(stage, cx) {
    const index = this.reviewStages.indexOf(stage);
    if (index < 0 || this.reviewStages.length === 1) return;
    this.reviewStages.splice(index, 1);
    if (this.expandedRole === stage) this.expandedRole = null;
    this.preferencesDirty = true;
    cx.notify();
  }

  selectRoleAgent(slot, agentId, cx) {
    if (slot.agent === agentId) return;
    slot.agent = agentId;
    if (!agentId && this.expandedRole === slot) this.expandedRole = null;
    this.preferencesDirty = true;
    cx.notify();
  }

  toggleRole(slot, cx) {
    this.expandedRole = this.expandedRole === slot ? null : slot;
    cx.notify();
  }

  setRoleOption(role, slot, field, value, cx) {
    const cur = selectedOptions(role, slot);
    if (!cur || cur[field] === value) return;
    slot.options[slot.agent] = normalizeAgentOptions(
      slot.agent,
      { ...cur, [field]: value },
      roleDefaults(role, slot.agent),
    );
    this.preferencesDirty = true;
    cx.notify();
  }

  resetRoleOptions(role, slot, cx) {
    const agentId = slot.agent;
    const def = roleDefaults(role, agentId);
    const init = initialRoleOptions(role, agentId);
    if (def.model === init.model && def.effort === init.effort && def.permission === init.permission) {
      delete slot.options[agentId];
    } else {
      slot.options[agentId] = def;
    }
    this.preferencesDirty = true;
    cx.notify();
  }

  launch(cx) {
    const task = this.task.value();
    if (!task.trim() || this.launching) return;
    const snapshot = this.preferences();
    const { mode, implement, test } = snapshot;
    const leadOptions = selectedOptions("implement", this.implementer);
    const reviewChoices = this.reviewStages.map(slot => ({ id: slot.agent, options: selectedOptions("review", slot) }));
    const testOptions = selectedOptions("test", this.tester);
    const selection = contextSelection(this.project, [implement, ...reviewChoices.map(choice => choice.id), test]);
    this.launching = true;
    this.error = "";
    cx.notify();

    cx.spawn(async taskCx => {
      try {
        if (this.closed) return;
        this.saveDraft(task);
        const { folder, overlay, space: spaceId, machine = null, target = null } = this.project;
        const remote = Boolean(machine);
        const required = ["orchestration", "implement", "review", ...(test ? ["test"] : [])];
        const skills = Object.fromEntries(required.map(role => [role, bundledPath(bundledFile(roleSkills[role]).path)]));
        const content = Object.fromEntries(await Promise.all(required.map(async role =>
          [role, (await readTextFile(skills[role]))?.trim()])));
        if (this.closed) return;
        const missing = required.filter(role => !content[role]);
        if (missing.length) {
          this.error = tr("Run the layout installer to restore these skills.") + " " + missing.map(role => roleSkills[role]).join(", ");
          return;
        }
        const skillSource = role => remote ? { skillText: content[role] } : { skill: skills[role] };
        const hasDeepSeekHelper = test === "deepseek" || reviewChoices.some(choice => choice.id === "deepseek");
        const machineDeepSeek = remote && (implement === "deepseek" || hasDeepSeekHelper)
          ? await resolveMachineDeepSeekLauncher(machine, { notifyOnError: false }) : null;
        if (this.closed) return;
        const argsFor = (id, options) => {
          if (id === "deepseek") return machineDeepSeek ? machineDeepSeek.argsFor(options) : localDeepSeekArgs(options);
          return buildAgentArgs(id, options, { ssh: Boolean(target) });
        };
        const reviewers = reviewChoices.map(({ id, options }, index) => ({
          round: index + 1, id, argv: argsFor(id, options),
        }));
        const cwd = target ? await sshAgentWorkspace(spaceId) : folder;
        if (this.closed) return;
        const space = spaces().find(space => space.id === spaceId);
        checkLaunchProject(this.project, spaceId);
        const ssh = sshProject(space);
        const context = await resolveContext(this.project, selection);
        if (this.closed) return;
        const [firstReviewer, ...additionalReviewers] = reviewers;
        const runId = newContextRun(), receipt = runId + ".lead";
        const plan = {
          mode, task, folder: cwd, language: language(), implementer: implement, contextRun: runId,
          reviewRounds: reviewers.length,
          reviewer: { ...firstReviewer, ...skillSource("review") }, additionalReviewers,
          tester: test ? { id: test, argv: argsFor(test, testOptions), ...skillSource("test") } : null,
          ...(context ? { context } : {}),
          ...(hasDeepSeekHelper && machineDeepSeek?.prefix.length ? { deepSeekArgvPrefix: machineDeepSeek.prefix } : {}),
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
        const prompt = "Herdr: " + receipt + "\n" + instruction + sshContext + "Use the role assignments from this form. " +
          (context ? "Apply the context files selected for the implementer's client. Pass each helper the files selected for its own client. " : "") +
          "The task field is the user's request. Run configuration: " + JSON.stringify(plan);
        const name = tr("Orchestration") + " · " + agents[implement].name;
        const leadArgs = argsFor(implement, leadOptions);
        const lead = implement === "deepseek" && machineDeepSeek ? machineDeepSeek.prefix.concat(leadArgs) : leadArgs;
        const opened = await openAgentTab({ space, folder: cwd }, { id: implement, name, argv: lead, prompt, local: !remote, receipt }, () => {
          if (this.closed) return false;
          checkLaunchProject(this.project, spaceId);
          return true;
        });
        if (!opened) return;
        const roles = [
          { id: implement, role: "Implementer", stage: "lead", defaults: [roleSkills.orchestration, roleSkills.implement] },
          ...reviewers.map(({ id, round }) => ({ id, role: "Reviewer", stage: "review-" + round, round, defaults: [roleSkills.review] })),
          ...(test ? [{ id: test, role: "Tester", stage: "test", defaults: [roleSkills.test] }] : []),
        ];
        for (const [agent, files] of Object.entries(selection)) {
          recordContext(this.project, agent, roles.filter(row => row.id === agent).map(row => ({
            role: row.role, stage: row.stage, ...(row.round ? { round: row.round } : {}),
            files: uniqueFiles([...row.defaults.map(bundledFile), ...files]),
          })), runId);
        }
        this.savePreferences(snapshot);
        closeOverlay(overlay);
      } catch (error) {
        this.error = String(error);
      } finally {
        this.launching = false;
        if (!this.closed) taskCx.notify();
      }
    });
  }

  optionGroup(sectionId, title, items, selected, onSelect) {
    const t = theme();
    return v_flex().flex_none().gap(5)
      .child(div().text_size(11).font_medium().text_color(t.muted).child(tr(title)))
      .child(h_flex().flex_wrap().gap(5)
        .children(items.map(item => {
          const active = selected === item.id;
          const danger = Boolean(item.danger);
          const activeBg = danger ? t.ansi1 + "28" : t.selected;
          const activeBorder = danger ? t.ansi1 : t.accent;
          const activeFg = danger ? t.ansi1 : t.foreground;
          return Button.new(`${sectionId}-${item.id}`).tab_index(0)
            .h(25).px(8).flex_none().items_center().justify_center().rounded(6).border_1()
            .border_color(active ? activeBorder : t.border)
            .bg(active ? activeBg : t.surface)
            .text_size(11.5).text_color(active ? activeFg : t.muted).cursor_pointer()
            .hover(s => s.bg(active ? activeBg : t.hover).text_color(danger ? t.ansi1 : t.foreground))
            .on_click((_e, cx) => onSelect(item.id, cx))
            .child(tr(item.label));
        })));
  }

  roleSection(role, slot, label, round) {
    const t = theme();
    const sectionId = round ? "review-" + round : role;
    const agentId = slot.agent;
    const choices = role === "test" ? [...agentPresets, { id: "", name: tr("No tester") }] : agentPresets;
    const expanded = Boolean(agentId) && this.expandedRole === slot;
    const schema = agentId ? AGENT_SCHEMAS[agentId] : null;
    const opts = selectedOptions(role, slot);
    const labels = agentId ? agentOptionLabels(agentId, opts) : null;
    const defaults = agentId ? roleDefaults(role, agentId) : null;
    const custom = opts && (opts.model !== defaults.model || opts.effort !== defaults.effort || opts.permission !== defaults.permission);
    const ssh = Boolean(this.project.target);
    const preview = agentId ? previewArgs(agentId, opts, { ssh }) : "";
    const options = (title, items, field) => this.optionGroup(`orch-${sectionId}-${agentId}-${field}`,
      title, items, opts[field], (value, cx) => this.setRoleOption(role, slot, field, value, cx));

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
          .tooltip(roleSkills[role]).child(label))
        .child(h_flex().flex_1().min_w(0).flex_wrap().items_center().gap(6)
          .children(choices.map(({ id, name }) => chip(sectionId + "-" + id, name, agentId === id,
            (_e, cx) => this.selectRoleAgent(slot, id, cx), label + " · " + name))))
        .when(Boolean(round && this.reviewStages.length > 1), row => {
          const removeLabel = tr("Remove review round") + " " + round;
          return row.child(chip("orch-remove-" + sectionId, "×", false,
            (_e, cx) => this.removeReviewStage(slot, cx), removeLabel).tooltip(removeLabel));
        }))
      .when(Boolean(agentId && schema && labels), el => el.child(
        Button.new(`orch-toggle-${sectionId}`).tab_index(0).w_full().px(4).py(3).rounded(6)
          .flex().items_center().gap(6).cursor_pointer().hover(s => s.bg(t.hover))
          .tooltip(tr("Configure model, reasoning and permissions"))
          .accessibility_label(`${label} · ${tr("Configure model, reasoning and permissions")}`)
          .on_click((_e, cx) => this.toggleRole(slot, cx))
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
          .child(options("Model", schema.models, "model"))
          .child(options("Reasoning effort", agentEffortsForModel(agentId, opts.model), "effort"))
          .child(options("Permissions", schema.permissions, "permission"))
          .child(h_flex().flex_wrap().items_center().gap(6)
            .child(chip("orch-context-" + sectionId, tr("Agent context"), false,
              () => openContextDialog(this.project, agentId)))
            .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted)
              .child([...(role === "implement" ? [roleSkills.orchestration] : []), roleSkills[role],
                ...selectedFiles(this.project, agentId).map(file => file.path)].join(" · "))))
          .child(h_flex().flex_none().items_center().gap(8).pt(2)
            .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim)
              .tooltip(preview).child(preview))
            .when(custom, el => el.child(
              Button.new(`orch-reset-${sectionId}`).tab_index(0).h(22).px(8).flex_none()
                .items_center().justify_center().rounded(5).border_1().border_color(t.border)
                .bg(t.surface).text_size(11).text_color(t.muted).cursor_pointer()
                .hover(s => s.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => this.resetRoleOptions(role, slot, cx))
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
      .child(v_flex().id("orchestration-body").flex_1().min_h(0).overflow_y_scrollbar().mode("always").p(16).gap(10)
        .child(div().text_size(18).font_medium().child(tr("Orchestration")))
        .child(div().truncate().text_size(11).text_color(t.muted).tooltip(location).child(location))
        .child(h_flex().flex_none().flex_wrap().gap(6).children(modes.map(({ id, label }) => chip(id, tr(label), this.mode === id,
          (_e, cx) => { if (this.mode === id) return; this.mode = id; this.preferencesDirty = true; cx.notify(); }))))
        .child(this.roleSection("implement", this.implementer, tr("Implementer")))
        .child(h_flex().flex_none().items_center().flex_wrap().gap(6)
          .child(div().text_size(12).font_medium().child(tr("Review rounds")))
          .children(reviewRoundCounts.map(count => chip("review-rounds-" + count, String(count),
            this.reviewStages.length === count, (_e, cx) => this.setReviewRounds(count, cx), tr("Review rounds") + " · " + count))))
        .children(this.reviewStages.map((stage, index) => this.roleSection("review", stage,
          this.reviewStages.length === 1 ? tr("Reviewer") : tr("Reviewer") + " " + (index + 1), index + 1)))
        .child(this.roleSection("test", this.tester, tr("Tester"))))
      .child(v_flex().flex_none().px(16).pt(10).gap(6).border_t(1).border_color(t.border)
        .child(h_flex().items_center().justify_between().gap(8)
          .child(div().text_size(12).font_medium().child(tr("Task")))
          .child(div().text_size(11).text_color(t.muted).child(tr("Enter for a new line"))))
        .child(Textarea.new(this.task).w_full().flex_none().px(10).py(8).text_size(14).cursor_text()
          .rounded(6).border_1().border_color(this.taskFocused ? t.accent : t.input).bg(t.surface)
          .accessibility_label(tr("Task")))
        .when(Boolean(this.error), el => el.child(div().id("orchestration-error").max_h(60).overflow_y_scrollbar()
          .text_size(12).text_color(t.blocked).child(this.error))))
      .child(h_flex().flex_none().items_center().justify_end().px(16).py(10).gap(8)
        .child(chip("cancel-orchestration", tr("Cancel"), false, () => closeOverlay(this.project.overlay)))
        .child(Button.new("run-orchestration").tab_index(0).h(28).px(12).items_center().justify_center().rounded(6)
          .bg(ready ? t.solid : t.surface).text_color(ready ? t.solid_foreground : t.dim).text_size(12).font_medium()
          .when(ready, el => el.cursor_pointer()).on_click((_e, cx) => this.launch(cx)).child(tr("Run team"))));
  }
}
