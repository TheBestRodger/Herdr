import { Button, h_flex } from "gpui-base";
import { div } from "gpui-kit";
import { appHome, focused, knownAgents, notify, run, spaces, theme, window } from "herdr";
import { language, tr } from "./language.js";

const agents = [
  { id: "codex", name: "Codex", argv: ["codex", "--no-daemon"] },
  { id: "agy", name: "AGY", argv: ["agy"] },
  { id: "deepseek", name: "DeepSeek" },
];

function openAgent(name, argv, space, folder) {
  const options = { argv, ...(folder ? { folder } : {}) };
  if (space) run("tab.new", { ...options, space: space.id, name });
  else run("space.new", { ...options, tab: name });
}

function start(agent, replaceKey, cx) {
  const space = spaces().find(item => item.active);
  const focus = focused();
  const folder = (focus?.space === space?.id && focus?.cwd) || space?.folder;
  if (agent.argv) {
    openAgent(agent.name, agent.argv, space, folder);
    return;
  }

  if (space?.machine) {
    // The local key belongs to this computer. A remote machine supplies its own launcher.
    cx.spawn(async () => {
      try {
        const choices = await knownAgents({ on: space.machine });
        const remote = choices.find(item => item.key === "deepseek" && item.installed);
        if (remote) openAgent(agent.name, remote.run, space, folder);
        else notify({ title: "DeepSeek", body: tr("Configure a DeepSeek launcher on this remote machine.") });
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
  openAgent(agent.name, argv, space, folder);
}

export default class Launchers {
  render() {
    const t = theme();
    return h_flex().size_full().min_w(0).items_center().gap(6).px(10)
      .bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().pr(4).text_size(11.5).text_color(t.muted).child(tr("Launch")))
      .children(agents.map(agent => {
        const hint = agent.id === "deepseek" && window()?.platform === "windows"
          ? tr("Open DeepSeek. Shift-click to replace the API key.")
          : tr("Open in a new tab") + " · " + agent.name;
        return Button.new("launch-" + agent.id).tab_index(0).accessibility_label(agent.name)
          .tooltip(hint).h(25).px(10).flex_none().flex().items_center().justify_center()
          .rounded(6).border(1).border_color(t.border).bg(t.surface).text_color(t.foreground)
          .text_size(12).font_medium().cursor_pointer().hover(style => style.bg(t.hover))
          .on_click((event, cx) => start(agent, event.modifiers?.shift === true, cx))
          .child(agent.name);
      }));
  }
}
