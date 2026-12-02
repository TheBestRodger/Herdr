import { Button, h_flex } from "gpui-base";
import { div } from "gpui-kit";
import { appHome, checking, exec, knownAgents, nextCommand, notify, readTextFile, settings, theme, window } from "herdr";
import { language, tr } from "./language.js";
import { chooseServer } from "./servers.js";
import { activeSpace, agentPresets, chooseProject, inProject, isHomeSession, openProjectTab, rememberSshSpaces, sshProject } from "./projects.js";

function start(agent, replaceKey, cx) {
  inProject(cx, project => {
    const open = argv => openProjectTab(project, { name: agent.name, argv });
    if (agent.argv) {
      open(agent.argv);
      return;
    }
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
          open(["bash", "-c", script.replace(/\r\n/g, "\n"), "deepseek", language(), JSON.stringify(JSON.parse(config))]);
        } catch {
          notify({ title: "DeepSeek", body: tr("Could not check the remote agents.") });
        }
      });
      return;
    }

    const dir = appHome() + "/mods/herdr-ru-en";
    const argv = window()?.platform === "windows"
      ? ["powershell.exe", "-NoLogo", "-NoProfile", "-File", dir + "/deepseek.ps1",
         "-UiLanguage", language(), ...(replaceKey ? ["-ReplaceKey"] : [])]
      : ["bash", dir + "/deepseek.sh", language()];
    open(argv);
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
        const compact = size.width / settings().zoom < 420;
        if (this.compact !== compact) { this.compact = compact; cx.notify(); }
      })
      .when(!this.compact, el => el.child(div().flex_none().pr(4).text_size(11.5).text_color(t.muted).child(tr("Add agent"))))
      .children(agentPresets.map(agent => {
        const hint = space?.machine ? tr("Open on server") + " · " + space.machine : agent.id === "deepseek" && window()?.platform === "windows"
          ? tr("Open DeepSeek. Shift-click to replace the API key.")
          : tr("Open in a new tab") + " · " + agent.name;
        return Button.new("launch-" + agent.id).tab_index(0).accessibility_label(agent.name)
          .tooltip(hint).h(25).px(this.compact ? 6 : 10).flex_none().flex().items_center().justify_center()
          .rounded(6).border(1).border_color(t.border).bg(t.surface).text_color(t.foreground)
          .text_size(12).font_medium().cursor_pointer().hover(style => style.bg(t.hover))
          .on_click((event, cx) => start(agent, event.modifiers?.shift === true, cx))
          .child(agent.name);
      }))
      .when(Boolean(folder || host) && !this.compact, el => {
        const location = [host, folder].filter(Boolean).join(" · ");
        return el.child(div().flex_1().min_w(0).truncate().text_right().text_size(11).text_color(t.muted).tooltip(location).child(location));
      });
  }
}
