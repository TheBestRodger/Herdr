import { Button, Checkbox, h_flex } from "gpui-base";
import { div, image, svg } from "gpui-kit";
import { appHome, checking, exec, knownAgents, nextCommand, notify, openOverlay, readTextFile, settings, theme, window } from "herdr";
import { checkLaunchProject, contextProject, contextPrompt, contextSelection, newContextRun, recordContext, resolveContext } from "./context-files.js";
import { openFileSearch } from "./file-search.js";
import { openHistory, rememberWorkspaces } from "./project-history.js";
import { language, tr } from "./language.js";
import { chooseServer } from "./servers.js";
import {
  activeSpace, agentPresets, chooseProject, deepSeekIconPath, inProject, isHomeSession, openAgentTab,
  rememberSshSpaces, requireSshAgentAccess, setSshAgentAccess,
  sshAgentWorkspace, sshProject, sshProjectInstructions,
} from "./projects.js";
import { openOrchestration } from "./orchestration.js";
import { withCodexModels } from "./codex-models.js";
import { openVoiceMenu } from "./voice-menu.js";
import { openCopyView } from "./terminal-copy.js";
import {
  CONFIGURABLE_AGENTS,
  buildAgentArgs,
  describeAgentOptions,
  getAgentOptions,
  hasCustomOptions,
} from "./agent-options.js";

const launcherIcons = {
  codex: ["icons/codex.svg"],
  agy: ["icons/antigravity.svg", "ansi5"],
  deepseek: [deepSeekIconPath, "ansi4"],
  claude: ["icons/claude.svg", "ansi3"],
};

function openOptions(agentId) {
  openOverlay({
    mod: "herdr-ru-en",
    kind: "popup",
    width: 400,
    height: 500,
    props: { part: "agentOptions", agent: agentId },
  });
}

export function localDeepSeekArgs(opts, replaceKey = false) {
  const dir = appHome() + "/mods/herdr-ru-en";
  const model = opts.model || "deepseek-flash[1m]";
  const effort = opts.effort && opts.effort !== "default" ? opts.effort : "";
  const permission = opts.permission && opts.permission !== "default" ? opts.permission : "";
  return window()?.platform === "windows"
    ? [
        "powershell.exe", "-NoLogo", "-NoProfile", "-File", dir + "/deepseek.ps1",
        "-UiLanguage", language(),
        "-Model", model,
        ...(effort ? ["-Effort", effort] : []),
        ...(permission === "full" ? ["-SkipPermissions"] : permission ? ["-PermissionMode", permission] : []),
        ...(replaceKey ? ["-ReplaceKey"] : []),
      ]
    : ["bash", dir + "/deepseek.sh", language(), "", model, effort, permission];
}

async function scriptDeepSeekLauncher() {
  const dir = appHome() + "/mods/herdr-ru-en";
  const [script, config] = await Promise.all([
    readTextFile(dir + "/deepseek.sh"),
    readTextFile(dir + "/deepseek-settings.json"),
  ]);
  if (!script || !config) throw new Error("DeepSeek launcher files");
  return {
    prefix: ["bash", "-c", script.replace(/\r\n/g, "\n"), "deepseek", language(), JSON.stringify(JSON.parse(config))],
    argsFor: opts => [
      opts.model || "deepseek-flash[1m]",
      opts.effort === "default" ? "" : opts.effort ?? "",
      opts.permission === "default" ? "" : opts.permission ?? "",
    ],
  };
}

export async function remoteDeepSeekArgs(opts) {
  const launcher = await scriptDeepSeekLauncher();
  return launcher.prefix.concat(launcher.argsFor(opts));
}

export async function resolveMachineDeepSeekLauncher(machine, { notifyOnError = true } = {}) {
  try {
    const choices = await knownAgents({ on: machine });
    const launcher = choices.find(item => item.key === "deepseek" && item.installed && Array.isArray(item.run) && item.run.length);
    if (launcher) return { prefix: [], argsFor: () => launcher.run };
    const claude = choices.some(item => item.key === "claude" && item.installed);
    const bash = claude && await exec("bash", ["--version"], { on: machine }).catch(() => null);
    if (bash?.code === 0) return await scriptDeepSeekLauncher();
    const message = tr("DeepSeek needs Claude Code and Bash or a DeepSeek launcher on this server.");
    if (notifyOnError) notify({ title: "DeepSeek · " + machine, body: message });
    else throw new Error(message);
  } catch (error) {
    if (!notifyOnError) throw error;
    notify({ title: "DeepSeek", body: tr("Could not check the remote agents.") });
  }
  return null;
}

export async function machineDeepSeekArgs(opts, machine, options) {
  const launcher = await resolveMachineDeepSeekLauncher(machine, options);
  return launcher && launcher.prefix.concat(launcher.argsFor(opts));
}

export function startAgent(agentOrId, replaceKey, cx, dismiss) {
  const agent = typeof agentOrId === "string"
    ? agentPresets.find(item => item.id === agentOrId)
    : agentOrId;
  if (!agent) return;
  // The host program table calls the AGY launcher "antigravity".
  const id = agent.id ?? (agent.key === "antigravity" ? "agy" : agent.key);

  inProject(cx, async project => {
    const ssh = sshProject(project.space);
    if (!requireSshAgentAccess(ssh, agent.name)) return;
    try {
      const location = contextProject(project.space ?? null, project.folder);
      const selection = location && CONFIGURABLE_AGENTS.has(id) ? contextSelection(location, [id]) : {};
      let argv = agent.run ?? agent.argv;
      if (id === "deepseek") {
        const opts = getAgentOptions(id);
        const machine = project.space?.machine;
        argv = agent.run ?? (machine ? await machineDeepSeekArgs(opts, machine) : localDeepSeekArgs(opts, replaceKey));
      } else if (CONFIGURABLE_AGENTS.has(id)) {
        argv = buildAgentArgs(id, getAgentOptions(id), { ssh: Boolean(ssh), run: agent.run });
      }
      if (!argv) return;
      const folder = ssh ? await sshAgentWorkspace(project.space.id) : project.folder;
      if (location) checkLaunchProject(location, project.space?.id);
      const context = await resolveContext(location, selection);
      const runId = context ? newContextRun() : null;
      const receipt = runId && runId + ".agent";
      const prompt = (ssh || context) && [receipt && "Herdr: " + receipt, ssh && sshProjectInstructions(ssh),
        context && contextPrompt(context.files), "Wait for the user's task before running project commands."]
        .filter(Boolean).join("\n\n");
      await openAgentTab({ ...project, folder }, { id, name: agent.name, argv, prompt, local: !project.space?.machine, receipt }, () => {
        if (location) checkLaunchProject(location, project.space?.id);
        return true;
      });
      if (selection[id]) recordContext(location, id, [{ role: "Agent launch", stage: "agent", files: selection[id] }], runId);
    } catch (error) {
      notify({ title: agent.name, body: String(error) });
    }
  }, dismiss);
}

export default class Launchers {
  init(_props, cx) {
    this.width = 1000;
    if (checking()) return;
    cx.spawn(async task => {
      for (;;) {
        const command = await nextCommand();
        if (command === "open-project") chooseProject(task);
        if (command === "history") openHistory();
        if (command === "search-files") openFileSearch();
        if (command === "choose-server") chooseServer();
        if (command === "orchestration") openOrchestration(task);
        if (command === "copy-view") openCopyView();
        if (command === "voice") openVoiceMenu();
      }
    });
  }

  render() {
    return withCodexModels(() => this.toolbar());
  }

  toolbar() {
    rememberSshSpaces();
    this.workspaceSnapshot = rememberWorkspaces(this.workspaceSnapshot);
    const t = theme();
    const space = activeSpace();
    const ssh = sshProject(space);
    const folder = ssh?.folder ?? (space && !isHomeSession(space) && space.folder);
    const host = space?.machine ?? ssh?.target;
    const prefs = settings();
    const logicalWidth = (this.width ?? 1000) / prefs.zoom;
    const icons = prefs.theme === "herdr-night-run" && logicalWidth >= (ssh ? 960 : 760);
    const compact = logicalWidth < (ssh ? 820 : 640);
    const tight = logicalWidth < (ssh ? 560 : 470);
    return h_flex().size_full().min_w(0).items_center().gap(tight ? 4 : 6).px(tight ? 6 : 10)
      .bg(t.chrome).border_b(1).border_color(t.border)
      .on_size_change((size, cx) => {
        if (this.width !== size.width) { this.width = size.width; cx.notify(); }
      })
      .when(!compact, el => el.child(div().flex_none().pr(4).text_size(11.5).text_color(t.muted).child(tr("Add agent"))))
      .when(Boolean(ssh), el => {
        const label = tr("Allow agent SSH access");
        const hint = ssh.target + " · " + tr("Agents run locally. Codex gets network access for this session.");
        const enabled = ssh.allowAgentSsh === true;
        return el.child(h_flex().flex_none().tooltip(hint).child(
          Checkbox.new("allow-ssh-agents").tab_index(0).checked(enabled).accessibility_label(label)
            .h(25).px(6).flex_none().flex().items_center().gap(5).rounded(6).cursor_pointer()
            .hover(style => style.bg(t.hover)).text_size(11.5).text_color(t.foreground)
            .on_change(checked => setSshAgentAccess(space, checked))
            .child(div().size(14).flex_none().flex().items_center().justify_center().rounded(3)
              .border_1().border_color(enabled ? t.accent : t.dim)
              .text_color(t.accent).text_size(11).child(enabled ? "✓" : ""))
            .child(compact ? "SSH" : label)));
      })
      .children(agentPresets.map(agent => {
        const [icon, color] = launcherIcons[agent.id] ?? [];
        const configurable = CONFIGURABLE_AGENTS.has(agent.id);
        const custom = configurable && hasCustomOptions(agent.id);
        const summary = configurable ? describeAgentOptions(agent.id) : "";
        let baseHint = tr("Open in a new tab") + " · " + agent.name;
        if (space?.machine) baseHint = tr("Open on server") + " · " + host;
        else if (ssh) baseHint = tr("Open locally with SSH access") + " · " + host;
        else if (agent.id === "deepseek" && window()?.platform === "windows") {
          baseHint = tr("Open DeepSeek. Shift-click to replace the API key.");
        }
        const hint = summary ? `${baseHint} (${summary})` : baseHint;
        const launch = Button.new("launch-" + agent.id).tab_index(0).accessibility_label(agent.name)
          .tooltip(hint).px(compact ? 6 : 9).flex_none().flex().items_center().justify_center()
          .text_color(t.foreground).text_size(12).font_medium().cursor_pointer()
          .hover(style => style.bg(t.hover))
          .on_click((event, cx) => startAgent(agent, event.modifiers?.shift === true, cx))
          .when(icons && icon, el => el.gap(5).child((color ? svg(icon).text_color(t[color]) : image(icon)).size(14).flex_none()))
          .child(agent.name);

        if (!configurable) {
          return launch.h(25).rounded(6).border(1).border_color(t.border).bg(t.surface);
        }

        const optsLabel = `${agent.name} · ${tr("Configure model, reasoning and permissions")}`;
        const optsHint = summary ? `${optsLabel} (${summary})` : optsLabel;
        return h_flex()
          .id("launch-group-" + agent.id)
          .h(25)
          .flex_none()
          .items_center()
          .rounded(6)
          .border(1)
          .border_color(custom ? t.accent : t.border)
          .bg(t.surface)
          .overflow_hidden()
          .child(launch.h_full()
            .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOptions(agent.id); }))
          .child(div().w(1).h(15).flex_none().bg(t.border))
          .child(
            Button.new("launch-opts-" + agent.id).tab_index(0).h_full().px(5).flex().items_center().justify_center().gap(3)
              .cursor_pointer().text_size(10).text_color(custom ? t.accent : t.dim)
              .hover(style => style.bg(t.hover).text_color(t.foreground))
              .tooltip(optsHint).accessibility_label(optsLabel)
              .on_click(() => openOptions(agent.id))
              .when(custom, el => el.child(div().size(5).rounded(3).bg(t.accent)))
              .child("▾")
          );
      }))
      .child(
        Button.new("launch-orchestration").tab_index(0).h(25).px(tight ? 7 : 9).flex_none()
          .items_center().justify_center().rounded(6).border_1().border_color(t.border)
          .bg(t.surface).text_color(t.foreground).text_size(12).font_medium().cursor_pointer()
          .tooltip(tr("Orchestration")).accessibility_label(tr("Orchestration"))
          .hover(style => style.bg(t.hover)).on_click((_e, cx) => openOrchestration(cx))
          .when(icons, el => el.flex().gap(5).child(svg("mods/workspace-chrome/branch.svg").size(14).text_color(t.done)))
          .child(tight ? "→" : tr("Orchestration")),
      )
      .when(Boolean(folder || host) && !compact, el => {
        const location = [host, folder].filter(Boolean).join(" · ");
        return el.child(div().flex_1().min_w(0).truncate().text_right().text_size(11).text_color(t.muted).tooltip(location).child(location));
      });
  }
}
