import { div } from "gpui-kit";
import { Button, h_flex, Textarea, TextareaState, v_flex } from "gpui-base";
import { appHome, closeOverlay, home, notify, openOverlay, readTextFile, run, shared, setShared, spaces, theme, window } from "herdr";
import { buildAgentArgs, getAgentOptions } from "./agent-options.js";
import { language, tr } from "./language.js";
import { localDeepSeekArgs, remoteDeepSeekArgs } from "./launchers.js";
import { agentPresets, inProject, openProjectTab, sshProject } from "./projects.js";
import { sshTerminalCommand } from "./ssh.js";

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
const permission = {
  codex: { implement: "workspace", review: "read-only", test: "workspace" },
  agy: { implement: "accept-edits", review: "plan", test: "default" },
  deepseek: { implement: "acceptEdits", review: "plan", test: "default" },
  claude: { implement: "acceptEdits", review: "plan", test: "default" },
};

function agentArgs(id, role, remote) {
  const opts = { ...getAgentOptions(id), permission: permission[id][role] };
  if (id === "deepseek") return remote ? remoteDeepSeekArgs(opts) : localDeepSeekArgs(opts);
  if (id === "claude") return ["claude", "--permission-mode", opts.permission];
  return buildAgentArgs(id, opts);
}

function withPrompt(id, argv, prompt) {
  if (id === "agy") return [...argv, "--prompt-interactive", prompt];
  if (id === "deepseek") return [...argv, ...(argv[0] === "bash" ? [] : ["-InitialPrompt"]), prompt];
  return [...argv, "--", prompt];
}

function windowsLaunchArgs([command, ...args]) {
  // Carry the arguments through Herdr's interactive PowerShell as a single safe token.
  const bytes = encodeURIComponent(JSON.stringify({ command, args }))
    .replace(/%([a-f0-9]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  return ["powershell.exe", "-NoLogo", "-NoProfile", "-File",
    appHome() + "/mods/herdr-ru-en/start-orchestration.ps1", "-LaunchData", btoa(bytes)];
}

// Plain SSH spaces have a local terminal. Host the lead in the server's own
// Core so it can start helpers and the SSH tab can attach interactively.
const attachSshLead = [
  'if ! command -v hc >/dev/null 2>&1; then PATH="$HOME/.local/bin:$PATH"; export PATH; fi',
  'if ! command -v hc >/dev/null 2>&1; then printf "%s\\n" "$2" >&2; exit 127; fi',
  'folder="$1"; shift 2',
  'name="orch-$(date +%s)-$$"',
  'hc run --bg --no-parent --name "$name" --cwd "$folder" -- "$@" && exec hc attach "$name"',
].join("; ");

export function openOrchestration(cx) {
  inProject(cx, ({ space, folder }) => {
    const ssh = sshProject(space);
    const projectFolder = ssh?.folder ?? folder;
    if (!projectFolder) {
      notify({ title: tr("Orchestration"), body: tr("Orchestration needs a project folder.") });
      return;
    }
    openOverlay({
      mod: "herdr-ru-en", kind: "dialog", width: 548, height: 414,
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
    this.task = TextareaState.new({ placeholder: tr("Describe the task, files in scope, and how to verify the result."),
      value: this.savedDraft, rows: 4 });
    this.task.on("change", (_event, task) => task.notify());
    this.task.focus();
  }

  close() {
    this.closed = true;
    this.saveDraft(this.task.value());
    this.task.release();
  }

  saveDraft(task) {
    if (task === this.savedDraft) return;
    setShared(this.draftKey, task);
    this.savedDraft = task;
  }

  launch(cx) {
    const task = this.task.value();
    if (!task.trim() || this.launching) return;
    const roles = { ...this.roles };
    const mode = this.mode;
    this.launching = true;
    this.error = "";
    cx.notify();

    cx.spawn(async taskCx => {
      try {
        if (this.closed) return;
        this.saveDraft(task);
        const { implement, review, test } = roles;
        const { folder, overlay, machine = null, target = null } = this.project;
        const server = machine ?? target;
        const remote = Boolean(server);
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
          id, argv: await agentArgs(id, role, remote),
          ...(remote ? { skillText: content[role] } : { skill: skills[role] }),
        });
        const [lead, reviewer, tester] = await Promise.all([
          agentArgs(implement, "implement", remote),
          helper(review, "review"),
          test ? helper(test, "test") : null,
        ]);
        if (this.closed) return;
        const space = spaces().find(space => space.id === this.project.space);
        const ssh = sshProject(space);
        if (this.project.space && (!space || (space.machine ?? null) !== machine ||
            (ssh?.target ?? null) !== target || (ssh && ssh.folder !== folder))) {
          this.error = tr("The project is no longer open.");
          return;
        }
        const plan = {
          mode, task, folder, language: language(), implementer: implement, reviewer, tester,
          ...(remote ? { server, orchestrationSkill: content.orchestration, developerSkill: content.implement } : {}),
        };
        const instruction = remote
          ? "You are running on the project server. Apply orchestrationSkill and developerSkill from the run configuration. " +
            "Run all roles and project operations on this server in the specified folder. The server label is for display. "
          : "Read the Herdr orchestration skill at " + JSON.stringify(skills.orchestration) +
          " and the developer skill at " + JSON.stringify(skills.implement) +
          " before acting as the implementer and coordinator. ";
        const prompt = instruction + "Use the role assignments from this form. " +
          "The task field is the user's request. Run configuration: " + JSON.stringify(plan);
        const name = tr("Orchestration") + " · " + agents[implement].name;
        const argv = withPrompt(implement, lead, prompt);
        if (target) {
          const missingCore = tr("Install Herdr Core (hc) on the SSH server to run orchestration.");
          run("tab.new", { space: space.id, folder: home(), name,
            argv: sshTerminalCommand(target, ["sh", "-c", attachSshLead, "sh", folder, missingCore, ...argv]) });
        } else {
          openProjectTab({ space, folder }, { name,
            argv: !remote && window()?.platform === "windows" ? windowsLaunchArgs(argv) : argv });
        }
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
      .child(div().w(102).flex_none().text_size(12).font_medium().text_color(t.muted)
        .tooltip(skillNames[role]).child(tr(label)))
      .children(choices.map(({ id, name }) => chip(role + "-" + id, name, this.roles[role] === id,
        (_e, cx) => { this.roles[role] = id; cx.notify(); })));
  }

  render() {
    const t = theme();
    const ready = Boolean(this.task.value().trim()) && !this.launching;
    const location = [this.project.machine ?? this.project.target, this.project.folder].filter(Boolean).join(" · ");
    return v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .child(v_flex().flex_1().min_h(0).overflow_y_scroll().p(16).gap(10)
        .child(div().text_size(18).font_medium().child(tr("Orchestration")))
        .child(div().truncate().text_size(11).text_color(t.muted).tooltip(location).child(location))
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
