import { div, svg } from "gpui-kit";
import { Button, InputState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, props, readTextFile, run, theme, window } from "herdr";
import { buildAgentArgs, getAgentOptions } from "./agent-settings.js";
import { localDeepSeekArgs } from "./launchers.js";
import { tr } from "./language.js";
import { icon, iconButton, searchField } from "./workspace-ui.js";
import { findWorkspace, historyEntries, openWorkspace } from "./project-history.js";
import { activeSpace, agentPresets, folderName, openProjectTab, sshAgentAccessGranted, sshProject } from "./projects.js";

const page = 40;
const client = id => agentPresets.find(agent => agent.id === id)?.name;
const location = project => [project.machine || project.target, project.folder].filter(Boolean).join(" · ");

// Only an explicit session ID reaches the client's resume command. Running the
// original launch again would resend the task and could repeat an entire pipeline.
export function resumeChat({ agent, id, folder, project }) {
  if (!project) throw new Error(tr("No matching SSH workspace."));
  if (!client(agent) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) {
    throw new Error(tr("Invalid launch parameters."));
  }
  const space = findWorkspace(project);
  if (project.target) {
    if (!space) throw new Error(tr("Open this SSH project from Workspaces first."));
    if (!sshAgentAccessGranted(sshProject(space))) throw new Error(tr("Allow agent SSH access in this project."));
  }
  let argv;
  if (agent === "codex") {
    const command = project.target ? buildAgentArgs("codex", getAgentOptions("codex"), { ssh: true }) : ["codex", "--no-daemon"];
    argv = [...command, "resume", id];
  } else if (agent === "agy") argv = ["agy", "--conversation", id];
  else if (agent === "claude") argv = ["claude", "--resume", id];
  else {
    argv = localDeepSeekArgs(getAgentOptions("deepseek"));
    argv.push(window()?.platform === "windows" ? "-ResumeId" : "", id);
  }
  openProjectTab({ space, folder, workspaceName: project.name }, { name: id.slice(-8) + " · " + client(agent), argv });
}

function dateLabel(ms) {
  if (!ms) return "";
  const d = new Date(ms), two = n => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()) +
    " " + two(d.getHours()) + ":" + two(d.getMinutes());
}

async function recentFolders() {
  try {
    const view = JSON.parse(await readTextFile(appHome() + "/view.json"));
    return Array.isArray(view?.recent) ? view.recent.filter(entry => typeof entry?.folder === "string") : [];
  } catch { return []; }
}

export default class History {
  init(options, cx) {
    this.overlay = options.overlay;
    this.mode = activeSpace() ? "current" : "projects";
    this.search = InputState.new({});
    this.search.on("change", (_event, task) => { this.limit = page; task.notify(); });
    this.search.focus();
    this.limit = page;
    this.chats = [];
    this.recent = [];
    if (!checking()) this.load(cx);
  }

  close() {
    this.closed = true;
    this.search.release();
  }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    this.error = null;
    cx.spawn(async task => {
      try {
        const recent = await recentFolders();
        if (this.closed) return;
        this.recent = recent;
        const result = await exec("node", [appHome() + "/mods/herdr-ru-en/node-helper.cjs", "history"], { timeout: 15000 });
        if (this.closed) return;
        if (result.code !== 0) throw new Error();
        const { chats, failed } = JSON.parse(result.stdout);
        this.chats = chats;
        if (failed.length) this.error = tr("Could not read history") + " · " + failed.map(client).join(", ");
      } catch {
        this.error = tr("Could not read chat history. Check Node.js 22.15 or later.");
      } finally {
        this.loading = false;
        if (!this.closed) task.notify();
      }
    });
  }

  choose(item, cx) {
    try {
      if (item.agent) resumeChat(item);
      else openWorkspace(item);
      closeOverlay(this.overlay ?? props()?.overlay);
    } catch (error) {
      this.error = error.message;
      cx.notify();
    }
  }

  row(item, index, t) {
    const chat = Boolean(item.agent);
    const project = chat ? item.project : item;
    const path = project ? location(project) : item.folder;
    const name = chat ? item.title || item.id : item.name || folderName(item.folder, !item.machine && !item.target);
    const action = tr(chat ? "Resume" : item.open ? "Go to" : "Open");
    const hint = chat ? [name, path, item.id].join("\n") : path;
    return Button.new("history-entry-" + index).tab_index(0).flex().h(51).px(9).gap(10).flex_none()
      .items_center().rounded(6).cursor_pointer().tooltip(hint).accessibility_label(action + " · " + name)
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => this.choose(item, cx))
      .when(chat, el => el.child(div().w(66).flex_none().text_size(12).font_medium().text_color(t.accent).child(client(item.agent))))
      .when(!chat, el => el.child(svg("mods/workspace-chrome/" + (item.machine || item.target ? "server" : "folder") + ".svg")
        .size(15).flex_none().text_color(item.open ? t.accent : t.muted)))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(div().truncate().child(name))
        .child(div().truncate().text_ellipsis_middle().text_size(11.5).text_color(t.muted)
          .child(chat && item.title && this.mode === "current" ? item.id : path)))
      .when(chat, el => el.child(div().flex_none().text_size(11).text_color(t.muted).child(dateLabel(item.updated))))
      .child(div().flex_none().text_size(11.5).font_medium().text_color(t.accent).child(action));
  }

  render() {
    const t = theme();
    const { projects, chats } = historyEntries(this.chats, this.recent);
    const active = projects.find(project => project.active);
    const current = this.mode === "current", folders = this.mode === "projects";
    const query = this.search.value().trim().toLowerCase();
    const rows = (folders ? projects : chats).filter(item => {
      if (current && !item.project?.active) return false;
      const project = item.project || item;
      return !query || [item.title, client(item.agent), item.id, project.name, location(project), dateLabel(item.updated)]
        .join(" ").toLowerCase().includes(query);
    });
    const button = (id, label, action, selected) => Button.new("history-" + id)
      .tab_index(0).h(28).px(9).flex_none().rounded(6).items_center().justify_center().cursor_pointer()
      .bg(selected ? t.selected : t.popover).text_color(selected ? t.accent : t.muted)
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => { action(cx); cx.notify(); }).child(tr(label));
    const mode = (id, label) => button(id, label, () => {
      this.mode = id;
      this.limit = page;
      this.search.focus();
    }, this.mode === id);
    const empty = current && active?.machine ? tr("On a Herdr machine, resume chats in its terminal.")
      : query ? tr("No matches") : folders ? tr("No saved workspaces.") : tr("No saved chats here.");
    return v_flex().size_full().p(12).gap(8).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().h(32).flex_none().items_center().gap(8).px(4)
        .child(icon("clock", 16).text_color(t.accent))
        .child(div().text_size(15).font_semibold().child(tr("History")))
        .child(div().flex_1().min_w(0).truncate().text_ellipsis_middle().text_size(12).text_color(t.muted)
          .child(current && active ? location(active) : tr(folders ? "Saved on this computer" : "Local chat history")))
        .child(iconButton(t, "history-refresh", tr("Refresh"), this.loading ? icon("spinner").spin(1000) : "↻", (_e, cx) => this.load(cx)))
        .child(iconButton(t, "history-close", tr("Close"), icon("x"), () => closeOverlay(this.overlay ?? props()?.overlay))))
      .child(h_flex().flex_none().gap(4).items_center()
        .when(Boolean(active), el => el.child(mode("current", "This project")))
        .child(mode("all", "All chats")).child(mode("projects", "Workspaces")))
      .child(searchField(t, this.search, tr(folders ? "Search projects" : "Search by chat, agent, folder or ID"),
        "history-clear", () => { this.limit = page; }))
      .when(Boolean(this.error), el => el.child(div().px(8).flex_none().text_color(t.blocked).child(this.error)))
      .child(v_flex().id("history-list-" + this.mode).flex_1().min_h(0).overflow_y_scrollbar()
        .when(!rows.length, el => el.child(v_flex().min_h(170).items_center().justify_center().gap(10).px(16)
          .child(icon(this.loading ? "spinner" : query ? "search" : folders ? "folder" : "clock", 24)
            .text_color(t.dim).when(this.loading, glyph => glyph.spin(1000)))
          .child(div().text_color(t.muted).child(this.loading ? tr("Loading…") : empty))
          .when(!this.loading && !query, box => box.child(folders
            ? button("open-folder", "Open folder", () => {
                closeOverlay(this.overlay ?? props()?.overlay);
                run("herdr-ru-en.open-project");
              }, true)
            : button("browse", current ? "All chats" : "Workspaces", () => {
                this.mode = current ? "all" : "projects";
                this.limit = page;
                this.search.focus();
              }, true)))))
        .children(rows.slice(0, this.limit).map((item, index) => this.row(item, index, t)))
        .when(rows.length > this.limit, el => el.child(button("more", "Show more", () => { this.limit += page; }))))
      .when(rows.length > 0, el => el.child(h_flex().px(6).gap(10).flex_none().text_size(11.5).text_color(t.muted)
        .child(div().flex_1().min_w(0).truncate().child(tr(folders ? "Reopening a closed workspace opens its folder."
          : "A saved chat opens in a new tab. No task is sent.")))
        .child(div().child(this.loading ? tr("Loading…") : String(rows.length)))));
  }
}
