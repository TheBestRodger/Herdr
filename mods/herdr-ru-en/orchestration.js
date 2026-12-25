import { div } from "gpui-kit";
import { Button, h_flex, Input, InputState, Textarea, TextareaState, v_flex } from "gpui-base";
import { appHome, closeOverlay, knownAgents, notify, openOverlay, readTextFile, shared, setShared, spaces, theme } from "herdr";
import {
  bundledFile, bundledPath, checkLaunchProject, contextSelection, isRoleSkill, newContextRun, recordContext,
  resolveSelection, roleSkills, selectedFiles, uniqueFiles,
} from "./context-files.js";
import { openContextDialog } from "./context-panel.js";
import {
  AGENT_SCHEMAS, agentEffortsForModel, agentOptionLabels, buildAgentArgs, normalizeAgentOptions,
} from "./agent-settings.js";
import { counted, language, tr } from "./language.js";
import { localDeepSeekArgs, resolveMachineDeepSeekLauncher } from "./launchers.js";
import {
  agentPresets, inProject, interactiveAgentArgs, openAgentTab, requireSshAgentAccess,
  sshAgentWorkspace, sshProject, sshProjectInstructions,
} from "./projects.js";
import { sshTarget } from "./ssh.js";
import { codexWindowLabel, loadCodexModels, withCodexModels } from "./codex-models.js";
import { deepSeekModelSummary, loadDeepSeekModels, withDeepSeekModels } from "./deepseek-models.js";
import {
  MAX_REVIEW_ROUNDS, PipelineWindow, agents, cloneReviewStage, dragMarker, initialRoleOptions, lastPipeline,
  loadPipeline, modes, pipelineSettings, preferencesKey, reviewFocuses, reviewOnlyHint, reviewStrategies,
  roleDefaults, savedPipelines, savePipeline, selectedOptions, strategyFor, teamRoles, templates, useReviewOnly,
} from "./pipelines.js";
import { choice, icon } from "./workspace-ui.js";

export { MAX_REVIEW_ROUNDS };

function chip(id, label, active, onClick, accessibleLabel = label) {
  const t = theme();
  return Button.new(id).tab_index(0).h(27).px(8).flex_none()
    .items_center().justify_center().rounded(6).border_1()
    .border_color(active ? t.accent : t.border).bg(active ? t.selected : t.surface)
    .text_size(12).text_color(t.foreground).cursor_pointer().hover(style => style.bg(t.hover))
    .accessibility_label(accessibleLabel).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(onClick).child(label);
}

function pipelineDescription({ mode, implement, reviewStages, test, reviewStrategy }) {
  const name = id => typeof id === "string" && Object.hasOwn(agents, id) ? agents[id].name : "—";
  const reviewers = Array.isArray(reviewStages) ? reviewStages.map(stage => name(stage?.agent)) : [];
  if (mode === "review-only") return tr("Review only") + " · " + reviewers.join(" + ");
  const strategy = strategyFor({ reviewStages, reviewStrategy });
  return [tr(strategy.label), name(implement), reviewers.join(strategy.id === "sequential" ? " → " : " + "),
    test ? name(test) : tr("No tester")].join(" · ");
}

class PipelineLibrary {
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
            .child(row("saved-" + index, name, pipelineDescription(settings), settings))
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

function planView(team, roles) {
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
      mod: "herdr-ru-en", kind: "window", key: "herdr-ru-en.orchestration",
      props: { part: "orchestration", space: space?.id, folder: projectFolder,
        machine: space?.machine ?? null, target: ssh?.target ?? null },
    });
  });
}

export default class Orchestration {
  init(options, cx) {
    this.project = options;
    this.frame = new PipelineWindow("editor");
    this.handle = cx?.focus_handle();
    const { machine = null, target = null, folder } = options;
    this.draftKey = preferencesKey + ".draft." + JSON.stringify([machine, target, folder]);
    this.savedDraft = shared(this.draftKey) ?? "";
    Object.assign(this, lastPipeline());
    this.expandedRole = null;
    this.preferencesDirty = false;
    // PR boundaries can change within one project. Never put them into reusable settings or a restored draft.
    this.prScope = InputState.new({ placeholder: tr("For this run only. E.g. compare with main, focus on pagination.") });
    this.prScope.on("submit", () => this.task.focus());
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
    this.library?.close();
    this.saveDraft(this.task.value());
    this.savePreferences();
    this.prScope.release();
    this.task.release();
    this.handle?.release();
  }

  saveDraft(task) {
    if (task === this.savedDraft) return;
    setShared(this.draftKey, task);
    this.savedDraft = task;
  }

  savePreferences(snapshot) {
    if (!snapshot && !this.preferencesDirty) return;
    setShared(preferencesKey, { version: 2, ...(snapshot ?? pipelineSettings(this)) });
    this.preferencesDirty = false;
  }

  openLibrary(cx) {
    this.library = new PipelineLibrary(this, (settings, task) => {
      if (settings) {
        this.previous = settings === this.previous ? null : pipelineSettings(this);
        Object.assign(this, loadPipeline(settings));
        this.expandedRole = null;
        this.preferencesDirty = true;
        this.error = "";
      }
      this.library.close();
      this.library = null;
      this.task.focus();
      task.notify();
    });
    cx.notify();
  }

  togglePlan(cx) {
    this.showPlan = !this.showPlan;
    cx.notify();
    if (!this.showPlan || this.checkingAgents) return;
    this.checkingAgents = true;
    cx.spawn(async task => {
      try {
        this.programs = await knownAgents({ on: this.project.machine ?? null });
      } catch {
        this.programs = null;
      } finally {
        this.checkingAgents = false;
        if (!this.closed) task.notify();
      }
    });
  }

  selectMode(id, cx) {
    if (this.mode === id) return;
    if (id === "review-only") useReviewOnly(this);
    else this.mode = id;
    this.expandedRole = null;
    this.preferencesDirty = true;
    cx.notify();
  }

  get minReviewers() {
    return this.mode === "review-only" ? 2 : 1;
  }

  setReviewRounds(count, cx) {
    if (!Number.isInteger(count) || count < this.minReviewers || count > MAX_REVIEW_ROUNDS || count === this.reviewStages.length) return;
    if (count === 1) this.reviewStrategy = "sequential";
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
    if (index < 0 || this.reviewStages.length <= this.minReviewers) return;
    this.reviewStages.splice(index, 1);
    if (this.reviewStages.length === 1) this.reviewStrategy = "sequential";
    if (this.expandedRole === stage) this.expandedRole = null;
    this.preferencesDirty = true;
    cx.notify();
  }

  moveReviewStage(stage, offset, cx) {
    const index = this.reviewStages.indexOf(stage);
    if (index < 0 || !this.reviewStages[index + offset]) return;
    this.reviewStages.splice(index, 1);
    this.reviewStages.splice(index + offset, 0, stage);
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
    if (this.closed || this.library || !task.trim() || this.launching) return;
    const snapshot = pipelineSettings(this);
    const { mode, reviewStrategy, implement, test, managed } = snapshot;
    const scope = this.prScope.value().trim();
    const roles = teamRoles(mode === "review-only" ? snapshot : this);
    const chosen = contextSelection(this.project, roles.map(row => row.id));
    this.launching = true;
    this.error = "";
    cx.notify();

    cx.spawn(async taskCx => {
      try {
        if (this.closed) return;
        this.saveDraft(task);
        const { folder, overlay, space: spaceId, machine = null, target = null } = this.project;
        const remote = Boolean(machine);
        const required = [
          ...(managed ? [] : ["orchestration"]), ...(implement ? ["implement"] : []), "review", ...(test ? ["test"] : []),
        ];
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
        const hasDeepSeekHelper = roles.some(choice => choice.stage !== "lead" && choice.id === "deepseek");
        const machineDeepSeek = remote && (implement === "deepseek" || hasDeepSeekHelper)
          ? await resolveMachineDeepSeekLauncher(machine, { notifyOnError: false }) : null;
        if (this.closed) return;
        const argsFor = (id, options) => {
          if (id === "deepseek") return machineDeepSeek ? machineDeepSeek.argsFor(options) : localDeepSeekArgs(options);
          return buildAgentArgs(id, options, { ssh: Boolean(target) });
        };
        const cwd = target ? await sshAgentWorkspace(spaceId, { target, folder }) : folder;
        if (this.closed) return;
        const space = spaces().find(space => space.id === spaceId);
        checkLaunchProject(this.project, spaceId);
        const ssh = sshProject(space);
        const { selection, context } = await resolveSelection(this.project, chosen, { team: true, lead: managed ? null : implement });
        if (this.closed) return;
        checkLaunchProject(this.project, spaceId);
        const runId = newContextRun(), receipt = runId + ".lead";
        if (managed) {
          const config = {
            runId, task, mode, reviewStrategy, language: language(), cwd,
            project: { folder, machine, target, space: spaceId },
            scope: reviewStrategy === "consensus" ? scope : "",
            context, selection, skills: content,
            roles: roles.map(role => {
              const argv = argsFor(role.id, role.options);
              if (role.id !== "deepseek" || !machineDeepSeek) return { ...role, argv };
              return { ...role, argv: machineDeepSeek.prefix.concat(argv), native: !machineDeepSeek.prefix.length };
            }),
          };
          openOverlay({ mod: "herdr-ru-en", kind: "window", props: { part: "pipelineRun", config } });
          this.savePreferences(snapshot);
          closeOverlay(overlay);
          return;
        }
        const helperArgs = (id, options) => interactiveAgentArgs(id, argsFor(id, options), { local: !remote });
        const reviewers = roles.filter(role => role.round).map(({ id, options, round, focus }) => ({
          round, id, focus, argv: helperArgs(id, options),
        }));
        const [firstReviewer, ...additionalReviewers] = reviewers;
        const plan = {
          mode, task, folder: cwd, language: language(), implementer: implement, contextRun: runId,
          reviewStrategy, reviewRounds: reviewers.length,
          ...(reviewStrategy === "consensus" ? { consensus: {
            ...(scope ? { scope } : {}),
            participants: reviewers.map(({ round }) => "R" + round),
            maxExchanges: 2,
            // A Herdr machine cannot run a script from the workstation. The skill contains the same tally rules.
            ...(!remote ? { tallyArgv: ["node", appHome() + "/mods/herdr-ru-en/node-helper.cjs", "tally", String(reviewers.length)] } : {}),
          } } : {}),
          reviewer: { ...firstReviewer, ...skillSource("review") }, additionalReviewers,
          tester: test ? { id: test, argv: helperArgs(test, roles.at(-1).options), ...skillSource("test") } : null,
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
          (plan.consensus ? "Follow the consensus protocol. Collect independent reports, then exchange findings with the same reviewers before applying any review fix. " : "") +
          (context ? "Apply only the implementer's context. Give each helper its own paths and locations, including inline text for Herdr workstation entries. Never open helper-only files. " : "") +
          "The task field is the user's request. Run configuration: " + JSON.stringify(plan);
        const name = tr("Orchestration") + " · " + agents[implement].name;
        const leadArgs = argsFor(implement, roles[0].options);
        const lead = implement === "deepseek" && machineDeepSeek ? machineDeepSeek.prefix.concat(leadArgs) : leadArgs;
        const opened = await openAgentTab({ space, folder: cwd }, { id: implement, name, argv: lead, prompt, local: !remote, receipt }, () => {
          if (this.closed) return false;
          checkLaunchProject(this.project, spaceId);
          return true;
        });
        if (!opened) return;
        for (const [agent, files] of Object.entries(selection)) {
          recordContext(this.project, agent, roles.filter(row => row.id === agent).map(row => ({
            role: row.role, stage: row.stage, ...(row.round ? { round: row.round, focus: row.focus } : {}),
            ...(agent === "deepseek" && machineDeepSeek && !machineDeepSeek.prefix.length
              ? {} : { model: row.options.model, effort: row.options.effort }),
            files: uniqueFiles([...row.skills.map(bundledFile), ...files]),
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
      .child(div().text_size(12).font_medium().text_color(t.muted).child(tr(title)))
      .child(h_flex().flex_wrap().gap(5).children(items.map(item =>
        choice(t, sectionId + "-" + item.id, tr(item.label), selected === item.id,
          (_e, cx) => onSelect(item.id, cx), { danger: Boolean(item.danger) }))));
  }

  permissionGroup(role, slot, sectionId, permission) {
    return this.optionGroup(`orch-${sectionId}-${slot.agent}-permission`, "Permissions",
      AGENT_SCHEMAS[slot.agent].permissions, permission,
      (value, cx) => this.setRoleOption(role, slot, "permission", value, cx));
  }

  roleSection(role, slot, label, round) {
    const t = theme();
    const reviewOnly = this.mode === "review-only";
    const configure = tr("Configure model, reasoning and permissions");
    const sectionId = round ? "review-" + round : role;
    const agentId = slot.agent;
    const focus = reviewFocuses.find(item => item.id === slot.focus) ?? reviewFocuses[0];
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

    const detail = (title, value, changed = false) => div().min_w(0).truncate().text_size(11.5)
      .tooltip(tr(title) + " · " + value).text_color(changed ? t.accent : t.muted).child(value);
    const dot = () => div().flex_none().text_color(t.dim).child("·");

    return v_flex().flex_none().px(10).py(7).gap(4).rounded(8).border_1()
      .border_color(expanded ? t.accent : t.border).bg(t.surface)
      .child(h_flex().flex_none().items_center().gap(5)
        .child(div().w(95).flex_none().text_size(12.5).font_semibold().text_color(t.foreground)
          .tooltip(roleSkills[role]).child(label))
        .child(h_flex().flex_1().min_w(0).flex_wrap().items_center().gap(2)
          .children(choices.map(({ id, name }) => choice(t, sectionId + "-" + id, name, agentId === id,
            (_e, cx) => this.selectRoleAgent(slot, id, cx), { quiet: true, hint: label + " · " + name }))))
        .when(Boolean(round && this.reviewStages.length > 1), row => {
          const removeLabel = tr(reviewOnly ? "Remove reviewer" : "Remove review round") + " " + round;
          for (const [offset, direction, icon, caption] of [[-1, "up", "↑", "Move up"], [1, "down", "↓", "Move down"]]) {
            if (!this.reviewStages[round - 1 + offset]) continue;
            const hint = tr(caption) + " · " + label;
            row.child(chip("orch-" + direction + "-" + sectionId, icon, false,
              (_e, cx) => this.moveReviewStage(slot, offset, cx), hint).tooltip(hint));
          }
          if (this.reviewStages.length <= this.minReviewers) return row;
          return row.child(chip("orch-remove-" + sectionId, "×", false,
            (_e, cx) => this.removeReviewStage(slot, cx), removeLabel).tooltip(removeLabel));
        }))
      .when(Boolean(agentId && schema && labels), el => el.child(
        Button.new(`orch-toggle-${sectionId}`).tab_index(0).w_full().min_h(24).px(4).py(2).rounded(5)
          .flex().items_center().gap(8).cursor_pointer().hover(s => s.bg(t.hover))
          .tooltip(configure)
          .accessibility_label(`${label} · ${configure}`)
          .on_click((_e, cx) => this.toggleRole(slot, cx))
          .child(h_flex().flex_1().min_w(0).flex_wrap().items_center().gap(6)
            .child(detail("Model", tr(labels.model.label), opts.model !== defaults.model)
              .when(agentId === "deepseek", el => el.tooltip(tr("Model") + " · " + deepSeekModelSummary(opts.model))))
            .when(agentId === "codex", row => row.child(dot())
              .child(h_flex().flex_none().items_center().gap(3)
                .child(detail("Max context window", codexWindowLabel(opts.model)))
                .child(div().text_size(11.5).text_color(t.muted).child(tr("tokens")))))
            .when(opts.effort !== "default", row => row.child(dot())
              .child(detail("Reasoning", tr(labels.effort.label), opts.effort !== defaults.effort)))
            .when(Boolean(round && slot.focus), row => row.child(dot()).child(detail("Focus", tr(focus.label), true))))
          .child(detail("Permissions", tr(labels.permission.label), opts.permission !== defaults.permission)
            .flex_none().font_medium().when(Boolean(labels.permission.danger), cell => cell.text_color(t.ansi1)))
          .child(icon(expanded ? "chevron-down" : "chevron-right", 14).text_color(expanded ? t.accent : t.dim))
      ))
      .when(expanded && Boolean(schema), el => el.child(
        v_flex().flex_none().pt(8).gap(9).border_t(1).border_color(t.border)
          .when(Boolean(round), el => el.child(this.optionGroup("orch-focus-" + sectionId, "Review focus",
            reviewFocuses, slot.focus ?? "general", (value, cx) => {
              if (value === "general") delete slot.focus;
              else slot.focus = value;
              this.preferencesDirty = true;
              cx.notify();
            })))
          .child(options("Model", schema.models, "model"))
          .child(options("Reasoning effort", agentEffortsForModel(agentId, opts.model), "effort"))
          .child(this.permissionGroup(role, slot, sectionId, opts.permission))
          .child(h_flex().flex_wrap().items_center().gap(6)
            .when(agentId === "codex" && !this.project.machine, el => el.child(chip("orch-models-" + sectionId,
              tr("Load CLI models"), false, (_e, cx) => loadCodexModels(cx))))
            .when(agentId === "deepseek" && !this.project.machine, el => el.child(chip("orch-models-" + sectionId,
              tr("Load API models"), false, (_e, cx) => loadDeepSeekModels(cx))))
            .child(chip("orch-context-" + sectionId, tr("Agent context"), false,
              () => openContextDialog(this.project, agentId, { team: true })))
            .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted)
              .child([...(role === "implement" && !this.managed ? [roleSkills.orchestration] : []), roleSkills[role],
                ...selectedFiles(this.project, agentId).filter(file => !isRoleSkill(file))
                  .map(file => file.path)].join(" · "))))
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

  editor(narrow) {
    const t = theme();
    const reviewOnly = this.mode === "review-only";
    const countLabel = tr(reviewOnly ? "Reviewers" : "Review rounds");
    const counts = Array.from({ length: MAX_REVIEW_ROUNDS - this.minReviewers + 1 }, (_, index) => index + this.minReviewers);
    const strategy = strategyFor(this);
    const hint = this.managed && strategy.id === "sequential" ? "Each round checks the previous fixes."
      : this.managed && strategy.id === "parallel" ? "Wait for all reviews before applying fixes." : strategy.hint;
    return v_flex().id("orchestration-body").flex_1().min_h(0).overflow_y_scrollbar().px(16).pb(8).gap(8)
        .child(h_flex().flex_none().flex_wrap().gap(6).children(modes.map(({ id, label, noTest }) =>
          chip(id, tr(this.tester.agent || !noTest ? label : noTest), this.mode === id, (_e, cx) => this.selectMode(id, cx)))))
        .when(reviewOnly, el => el.child(div().flex_none().text_size(12).text_color(t.muted).child(tr(reviewOnlyHint))))
        .when(!reviewOnly, el => el.child(h_flex().flex_none().items_center().gap(6).when(narrow, row => row.flex_col().items_start())
          .child(h_flex().flex_none().gap(6).flex_wrap()
          .children([[true, "Herdr · live"], [false, "Lead agent"]].map(([managed, label]) =>
            chip(managed ? "orch-driver-herdr" : "orch-driver-agent", tr(label), this.managed === managed,
              (_e, cx) => { this.managed = managed; this.preferencesDirty = true; cx.notify(); }))))
          .child(div().when(!narrow, el => el.flex_1()).min_w(0).text_size(11.5).text_color(theme().muted)
            .child(tr(this.managed ? "Live stages, retries and decisions in Herdr." : "The implementer coordinates the team in its terminal."))))
        .child(this.roleSection("implement", this.implementer, tr("Implementer"))))
        .child(h_flex().flex_none().items_center().flex_wrap().gap(8)
          .child(div().text_size(12.5).font_medium().child(countLabel))
          .child(h_flex().flex_wrap().p(2).gap(2).rounded(7).bg(t.chrome)
            .children(counts.map(count => choice(t, "review-rounds-" + count, String(count),
              this.reviewStages.length === count, (_e, cx) => this.setReviewRounds(count, cx),
              { quiet: true, hint: countLabel + " · " + count }).w(28).px(0).h(25)))))
        .when(!reviewOnly && this.reviewStages.length > 1, el => el.child(h_flex().flex_none().items_center().gap(6)
          .when(narrow, row => row.flex_col().items_start())
          .child(h_flex().flex_none().gap(6).flex_wrap()
          .children(reviewStrategies.map(({ id, label }) =>
            chip("orch-" + id, tr(label), strategy.id === id, (_e, cx) => {
              this.reviewStrategy = id;
              this.preferencesDirty = true;
              cx.notify();
            }))))
          .child(div().when(!narrow, el => el.flex_1()).min_w(0).text_size(11).text_color(theme().muted).child(tr(hint)))))
        .children(this.reviewStages.map((stage, index) => this.roleSection("review", stage,
          this.reviewStages.length === 1 ? tr("Reviewer") : tr("Reviewer") + " " + (index + 1), index + 1)))
        .when(!reviewOnly, el => el.child(this.roleSection("test", this.tester, tr("Tester"))));
  }

  render() {
    return this.frame.render(size => this.library ? this.library.render()
      : withCodexModels(() => withDeepSeekModels(() => this.teamView(size))))
      .when(Boolean(this.handle), el => el.track_focus(this.handle))
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          cx.stop_propagation();
          if (this.library) this.library.done(null, cx);
          else closeOverlay(this.project.overlay);
        } else if (e.key === "enter" && (e.modifiers.control || e.modifiers.platform)) {
          cx.stop_propagation();
          this.launch(cx);
        }
      });
  }

  teamView({ width, height }) {
    const t = theme(), roles = teamRoles(this);
    const narrow = width < 550;
    const ready = Boolean(this.task.value().trim()) && !this.launching;
    const location = [this.project.machine ?? this.project.target, this.project.folder].filter(Boolean).join(" · ");
    const full = roles.filter(row => row.options.permission === "full");
    const strategy = strategyFor(this);
    const participants = this.mode === "review-only"
      ? counted(roles.length, "reviewer", "reviewers", "ревьюер", "ревьюера", "ревьюеров")
      : counted(roles.length, "role", "roles", "роль", "роли", "ролей");
    const overview = participants +
      (strategy.id !== "sequential" ? " · " + tr(strategy.label) : "") +
      (full.length ? " · " + tr("Full access") + " × " + full.length : "");
    return v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .child(h_flex().flex_none().px(16).py(narrow ? 8 : 12).items_center().gap(8).cursor_grab()
        .child(dragMarker())
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().truncate().text_size(narrow ? 15 : 17).font_semibold().child(tr("Orchestration")))
          .child(div().truncate().text_ellipsis_middle().text_size(11.5).text_color(t.muted).tooltip(location).child(location)))
        .when(!this.launching, el => el
          .when(!this.showPlan, row => row.child(chip("orch-pipelines", tr("Pipelines"), false, (_e, cx) => this.openLibrary(cx))))
          .child(chip("orch-plan", tr(this.showPlan ? "Back" : "Launch plan"), this.showPlan, (_e, cx) => this.togglePlan(cx)))))
      .child(v_flex().id("orch-workspace").flex_1().min_h(0).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(this.launching ? div().flex_1().px(16).text_size(13).child(tr("Preparing launch…"))
          : this.showPlan ? planView(this, roles) : this.editor(narrow)))
      .when(!this.launching, body => body.child(v_flex().flex_none().px(16).pt(10).gap(6).border_t(1).border_color(t.border)
        .id("orch-inputs").on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .when(strategy.id === "consensus", el => el.child(h_flex().flex_none().items_center().gap(8)
          .child(div().text_size(12).font_medium().child(tr("PR scope")))
          .child(Input.new(this.prScope).flex_1().min_w(0).h(28).px(8).text_size(12).cursor_text().rounded(6)
            .border_1().border_color(t.input).bg(t.surface).accessibility_label(tr("PR scope")))))
        .child(h_flex().items_center().justify_between().gap(8)
          .child(div().text_size(12).font_medium().child(tr("Task")))
          .child(div().text_size(11).text_color(t.muted).child((narrow ? "" : tr("Enter for a new line") + " · ") + "Ctrl+Enter — " + tr("Launch"))))
        .child(Textarea.new(this.task).w_full().flex_none().px(10).py(8).text_size(14).cursor_text()
          .when(height < 540, el => el.h(Math.max(48, Math.floor(height * 0.18))))
          .rounded(6).border_1().border_color(this.taskFocused ? t.accent : t.input).bg(t.surface)
          .accessibility_label(tr("Task")))
        .when(Boolean(this.error), el => el.child(div().id("orchestration-error").max_h(60).overflow_y_scrollbar()
          .text_size(12).text_color(t.blocked).child(this.error)))))
      .child(h_flex().flex_none().items_center().justify_end().pl(16).pr(22).py(10).gap(8)
        .id("orch-footer").on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(full.length ? t.ansi1 : t.muted).tooltip(overview).child(overview))
        .child(chip("cancel-orchestration", tr("Cancel"), false, () => closeOverlay(this.project.overlay)))
        .child(Button.new("run-orchestration").tab_index(0).h(28).px(12).items_center().justify_center().rounded(6)
          .bg(ready ? t.solid : t.surface).text_color(ready ? t.solid_foreground : t.dim).text_size(12).font_medium()
          .when(ready, el => el.cursor_pointer()).on_click((_e, cx) => this.launch(cx))
          .child(tr(this.mode === "review-only" ? "Run review" : "Run team"))));
  }
}
