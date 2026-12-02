import { Button, h_flex } from "gpui-base";
import { div } from "gpui-kit";
import { appHome, checking, exec, knownAgents, nextCommand, notify, openOverlay, readTextFile, settings, theme, window } from "herdr";
import { language, tr } from "./language.js";
import { chooseServer } from "./servers.js";
import { activeSpace, agentPresets, chooseProject, inProject, isHomeSession, openProjectTab, rememberSshSpaces, sshProject } from "./projects.js";
import { openOrchestration } from "./orchestration.js";
import {
  CONFIGURABLE_AGENTS,
  buildAgentArgs,
  describeAgentOptions,
  getAgentOptions,
  hasCustomOptions,
} from "./agent-options.js";

function openOptions(agentId) {
  openOverlay({
    mod: "herdr-ru-en",
    kind: "popup",
    width: 360,
    height: 430,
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

export function startAgent(agentOrId, replaceKey, cx) {
  const agent = typeof agentOrId === "string"
    ? agentPresets.find(item => item.id === agentOrId)
    : agentOrId;
  if (!agent) return;

  inProject(cx, project => {
    const open = argv => openProjectTab(project, { name: agent.name, argv });
    if (agent.argv) {
      const configured = CONFIGURABLE_AGENTS.has(agent.id) ? buildAgentArgs(agent.id) : null;
      open(configured ?? agent.argv);
      return;
    }

    const opts = getAgentOptions("deepseek");
    const model = opts.model || "deepseek-flash[1m]";
    const effort = opts.effort && opts.effort !== "default" ? opts.effort : "";
    const permission = opts.permission && opts.permission !== "default" ? opts.permission : "";

    const machine = project.space?.machine;
    if (machine) {
      cx.spawn(async () => {
        try {
          const choices = await knownAgents({ on: machine });
          const remote = choices.find(item => item.key === "deepseek" && item.installed);
          if (remote) { open(remote.run); return; }
          const claude = choices.some(item => item.key === "claude" && item.installed);
          const bash = claude && await exec("bash", ["--version"], { on: machine }).catch(() => null);
          if (bash?.code !== 0) {
            notify({ title: "DeepSeek · " + machine, body: tr("DeepSeek needs Claude Code and Bash or a DeepSeek launcher on this server.") });
            return;
          }
          const dir = appHome() + "/mods/herdr-ru-en";
          const [script, config] = await Promise.all([readTextFile(dir + "/deepseek.sh"), readTextFile(dir + "/deepseek-settings.json")]);
          if (!script || !config) throw new Error("DeepSeek launcher files");
          open([
            "bash", "-c", script.replace(/\r\n/g, "\n"), "deepseek",
            language(), JSON.stringify(JSON.parse(config)), model, effort, permission,
          ]);
        } catch {
          notify({ title: "DeepSeek", body: tr("Could not check the remote agents.") });
        }
      });
      return;
    }

    open(localDeepSeekArgs(opts, replaceKey));
  });
}

export default class Launchers {
  init(_props, cx) {
    if (checking()) return;
    cx.spawn(async task => {
      for (;;) {
        const command = await nextCommand();
        if (command === "open-project") chooseProject(task);
        if (command === "choose-server") chooseServer();
        if (command === "orchestration") openOrchestration(task);
      }
    });
  }

  render() {
    rememberSshSpaces();
    const t = theme();
    const space = activeSpace();
    const ssh = sshProject(space);
    const folder = ssh?.folder ?? (space && !isHomeSession(space) && space.folder);
    const host = space?.machine ?? ssh?.target;
    return h_flex().size_full().min_w(0).items_center().gap(6).px(10)
      .bg(t.chrome).border_b(1).border_color(t.border)
      .on_size_change((size, cx) => {
        const compact = size.width / settings().zoom < 570;
        if (this.compact !== compact) { this.compact = compact; cx.notify(); }
      })
      .when(!this.compact, el => el.child(div().flex_none().pr(4).text_size(11.5).text_color(t.muted).child(tr("Add agent"))))
      .children(agentPresets.map(agent => {
        const configurable = CONFIGURABLE_AGENTS.has(agent.id);
        const custom = configurable && hasCustomOptions(agent.id);
        const summary = configurable ? describeAgentOptions(agent.id) : "";
        const baseHint = space?.machine ? tr("Open on server") + " · " + space.machine : agent.id === "deepseek" && window()?.platform === "windows"
          ? tr("Open DeepSeek. Shift-click to replace the API key.")
          : tr("Open in a new tab") + " · " + agent.name;
        const hint = summary ? `${baseHint} (${summary})` : baseHint;

        if (!configurable) {
          return Button.new("launch-" + agent.id).tab_index(0).accessibility_label(agent.name)
            .tooltip(hint).h(25).px(this.compact ? 6 : 10).flex_none().flex().items_center().justify_center()
            .rounded(6).border(1).border_color(t.border).bg(t.surface).text_color(t.foreground)
            .text_size(12).font_medium().cursor_pointer().hover(style => style.bg(t.hover))
            .on_click((event, cx) => startAgent(agent, event.modifiers?.shift === true, cx))
            .child(agent.name);
        }

        const optsHint = `${agent.name} · ${tr("Model, depth & permissions")}${summary ? ` (${summary})` : ""}`;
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
          .child(
            Button.new("launch-" + agent.id).tab_index(0).accessibility_label(agent.name)
              .tooltip(hint).h_full().px(this.compact ? 6 : 9).flex().items_center().justify_center()
              .text_color(t.foreground).text_size(12).font_medium().cursor_pointer()
              .hover(style => style.bg(t.hover))
              .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOptions(agent.id); })
              .on_click((event, cx) => startAgent(agent, event.modifiers?.shift === true, cx))
              .child(agent.name)
          )
          .child(div().w(1).h(15).flex_none().bg(t.border))
          .child(
            div().id("launch-opts-" + agent.id).h_full().px(5).flex().items_center().justify_center().gap(3)
              .cursor_pointer().text_size(10).text_color(custom ? t.accent : t.dim)
              .hover(style => style.bg(t.hover).text_color(t.foreground))
              .tooltip(optsHint).accessibility_label(optsHint)
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click(() => openOptions(agent.id))
              .when(custom, el => el.child(div().size(5).rounded(3).bg(t.accent)))
              .child("▾")
          );
      }))
      .when(!this.compact, el => el.child(
        Button.new("launch-orchestration").tab_index(0).h(25).px(9).flex_none()
          .items_center().justify_center().rounded(6).border_1().border_color(t.border)
          .bg(t.surface).text_color(t.foreground).text_size(12).font_medium().cursor_pointer()
          .hover(style => style.bg(t.hover)).on_click((_e, cx) => openOrchestration(cx))
          .child(tr("Orchestration")),
      ))
      .when(Boolean(folder || host) && !this.compact, el => {
        const location = [host, folder].filter(Boolean).join(" · ");
        return el.child(div().flex_1().min_w(0).truncate().text_right().text_size(11).text_color(t.muted).tooltip(location).child(location));
      });
  }
}
