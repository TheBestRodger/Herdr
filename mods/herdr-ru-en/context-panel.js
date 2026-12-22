import { div, svg } from "gpui-kit";
import { Button, Checkbox, h_flex, InputState, v_flex } from "gpui-base";
import { agents, checking, closeOverlay, focused, hc, openOverlay, pickFiles, pickFolder, terminals, theme } from "herdr";
import {
  absolutePath, attachmentText, chatKey, checkLaunchProject, contextHistory, contextPath, contextProject, contextPrompt, contextSelection,
  defaultRule, developmentRule, developmentRules, discoverFiles, fileKey, instructionFile, isRoleSkill, projectFileAtPath, projectKey,
  readContextFile, recordContext, resolveSelection, searchFolders, selectFile, selectedFiles, serverFileAtPath,
  setDefaultRule, setSearchFolder, terminalReceipt,
} from "./context-files.js";
import { tr } from "./language.js";
import { sourceEditor, sourceState, syncSyntax } from "./source-view.js";
import { closePanel, icon, iconButton, panelHeader, searchField } from "./workspace-ui.js";
import { reviewFocuses } from "./pipelines.js";
import { activeSpace, agentPresets, isDeepSeek, sshProjectInstructions } from "./projects.js";
import { chooseContextFolder } from "./servers.js";

const pageSize = 80;

function sources(project) {
  return {
    project: "Project files", parents: "Parent folders",
    ...(project.target ? { server: "Server profile" } : {}),
    user: project.target ? "This computer" : "Personal files", herdr: "Herdr skills",
  };
}

function describeFile(project, file) {
  if (developmentRule(file)) return "Herdr · " + file.path;
  if (!project.target) return file.path;
  const host = file.source === "project" ? project.target : tr("This computer");
  return host + " · " + contextPath(project, file);
}

export function openContextDialog(project, agent, { team = false } = {}) {
  const { folder, target, machine } = project;
  openOverlay({ mod: "herdr-ru-en", kind: "dialog", width: 510, height: 550,
    props: { part: "context", project: { folder, target, machine }, agent, team } });
}

const teamChat = chat => chat?.receipt && chat.receipt.role !== "agent";

function activeChat() {
  const space = activeSpace(), focus = focused(), address = focus?.shown || focus?.terminal;
  if (!space || !address || space.id !== focus.space) return null;
  const report = agents().find(item => item.address === address && item.space === space.id);
  const tab = space.tabs.find(item => item.id === (report?.tab ?? focus.tab));
  const key = report?.program?.key;
  const preset = agentPresets.find(item => item.name === tab?.name || tab?.name?.endsWith(" · " + item.name));
  const terminal = terminals().find(item => item.address === address);
  const receipt = terminalReceipt(terminal);
  const project = contextProject(space);
  const recorded = receipt && project && agentPresets.find(agent => contextHistory(project, agent.id, { receipt }).length);
  let id = key === "antigravity" ? "agy" : key;
  if (!report) id = recorded?.id ?? preset?.id;
  else if (key === "claude" && (recorded ? recorded.id === "deepseek" : isDeepSeek({ tab, agent: report }))) id = "deepseek";
  if (!agentPresets.some(agent => agent.id === id)) return null;
  return { id, address, space: space.id, key: chatKey(terminal ?? { address }), receipt,
    ready: Boolean(report && ["idle", "done"].includes(report.status)) };
}

function button(id, label, action, selected = false) {
  const t = theme();
  return Button.new(id).tab_index(0).h(26).px(7).flex_none().items_center().justify_center().rounded(5)
    .border_1().border_color(selected ? t.accent : t.border).bg(selected ? t.selected : t.surface)
    .text_size(12).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
    .accessibility_label(label).on_click((_e, cx) => action(cx)).child(label);
}

export default class ContextPanel {
  init(options) {
    this.fixed = options.project;
    this.team = options.team;
    this.overlay = options.overlay;
    this.agent = options.agent ?? "codex";
    this.catalog = {};
    this.errors = {};
    this.limits = new Map();
    this.folded = new Set();
    this.view = "all";
    this.filter = InputState.new({});
    this.filter.on("change", (_e, cx) => { this.limits.clear(); cx.notify(); });
  }

  closePreview() {
    this.preview = null;
    this.editor?.release();
    this.editor = null;
  }

  close() {
    this.closed = true;
    this.closePreview();
    this.filter.release();
  }

  current(key) {
    const project = this.fixed ?? contextProject();
    return !this.closed && project && projectKey(project) === key;
  }

  refresh(project, cx) {
    this.requests = new Map();
    this.limits.clear();
    this.catalog = {};
    this.errors = {};
    this.note = "";
    this.folders = [];
    if (!project || checking()) return;
    for (const source of Object.keys(sources(project))) this.scan(project, source, cx);
    this.syncFolders(project, cx);
  }

  scan(project, source, cx, folder) {
    const key = projectKey(project), id = folder ?? source, request = {};
    this.requests.set(id, request);
    const current = () => this.requests.get(id) === request && this.current(key);
    cx.spawn(async task => {
      try {
        const files = await discoverFiles(project, source, folder, warning => {
          if (current()) this.errors[id] = warning;
        });
        if (current()) this.catalog[id] = files;
      } catch (error) {
        if (current()) this.errors[id] = error.message || String(error);
      } finally {
        if (current()) task.notify();
      }
    });
  }

  // The folder picker and other open panels can change the same shared list.
  syncFolders(project, cx) {
    const folders = searchFolders(project);
    for (const old of this.folders) {
      if (folders.includes(old)) continue;
      this.requests.delete(old);
      this.limits.delete(old);
      delete this.catalog[old];
      delete this.errors[old];
    }
    for (const folder of folders) {
      if (!this.requests.has(folder)) this.scan(project, "folder", cx, folder);
    }
    this.folders = folders;
  }

  addFolder(project, cx) {
    const key = projectKey(project), path = this.filter.value();
    this.note = "";
    this.filter.set_value("");
    if (project.target || project.machine) {
      const directory = path.startsWith("/") || path.startsWith("~/") || path === "~";
      chooseContextFolder(project, directory && !instructionFile(path) ? path : project.folder);
      return;
    }
    cx.spawn(async task => {
      try {
        const folder = await pickFolder({ prompt: tr("Add search folder") });
        if (folder && this.current(key)) setSearchFolder(project, folder, true);
      } catch (error) {
        if (this.current(key)) this.note = error.message || String(error);
      }
      if (this.current(key)) task.notify();
    });
  }

  openFile(project, file, cx) {
    this.closePreview();
    const key = projectKey(project), request = this.preview = { file };
    cx.spawn(async task => {
      try {
        const text = await readContextFile(project, file);
        if (this.preview !== request || !this.current(key)) return;
        this.editor = sourceState(file.path, { language: "md", readonly: true, soft_wrap: true, line_numbers: false, value: text });
      } catch (error) {
        if (this.preview === request) request.error = error.message || String(error);
      } finally {
        if (this.preview === request && this.current(key)) task.notify();
      }
    });
    cx.notify();
  }

  pick(project, agent, cx, team) {
    const key = projectKey(project);
    cx.spawn(async task => {
      try {
        const paths = await pickFiles({ prompt: tr("Add instruction files"), multiple: true });
        if (!this.current(key) || !paths) return;
        let skipped = false;
        for (const path of paths.filter(instructionFile)) {
          if (team && isRoleSkill({ path })) { skipped = true; continue; }
          const file = project.target ? { source: "user", path } : projectFileAtPath(project, path);
          selectFile(project, agent, file, true);
        }
        if (paths.some(instructionFile)) this.filter.set_value("");
        this.note = skipped ? tr("Herdr assigns team skills automatically.") :
          paths.every(instructionFile) ? "" : tr("Choose an AGENTS.md, AGENTS.override.md or SKILL.md file.");
      } catch (error) {
        if (this.current(key)) this.note = error.message || String(error);
      }
      if (this.current(key)) task.notify();
    });
  }

  addPath(project, agent, path, cx) {
    const key = projectKey(project);
    cx.spawn(async task => {
      try {
        const file = await serverFileAtPath(project, path);
        if (!this.current(key)) return;
        await attachmentText(project, file);
        if (!this.current(key)) return;
        selectFile(project, agent, file, true);
        if (this.filter.value() === path) this.filter.set_value("");
        this.note = "";
      } catch (error) {
        if (this.current(key)) this.note = error.message || String(error);
      }
      if (this.current(key)) task.notify();
    });
  }

  send(project, chat, cx) {
    if (this.sending || !chat?.ready || this.agent !== chat.id) return;
    const key = projectKey(project), chosen = contextSelection(project, [chat.id]);
    const ensureChat = () => {
      checkLaunchProject(project, chat.space);
      const current = activeChat();
      if (!this.current(key) || this.agent !== chat.id || current?.key !== chat.key || !current.ready || current.id !== chat.id) {
        throw new Error(tr("Select the idle agent tab again."));
      }
    };
    this.sending = true;
    this.note = "";
    cx.spawn(async task => {
      try {
        ensureChat();
        const { selection, context } = await resolveSelection(project, chosen, { team: teamChat(chat) });
        ensureChat();
        if (!context) {
          this.note = tr("No extra files selected.");
          return;
        }
        const message = (project.target ? sshProjectInstructions(project) + "\n\n" : "") +
          contextPrompt(context.files) + (teamChat(chat)
            ? "\nKeep your assigned role, permissions, task scope and response format."
            : "\nUse this context for the user's requests.");
        const result = await hc(["send", "--if", "idle", "--", chat.address, message]);
        if (result.code !== 0) throw new Error(result.stderr.trim() || tr("Could not add context to the chat."));
        recordContext(project, chat.id, [{ role: "Added to chat", address: chat.address, files: selection[chat.id] }], chat.key);
        if (this.current(key)) this.note = tr("Added to chat") + " · " + chat.address;
      } catch (error) {
        if (this.current(key)) this.note = error.message || String(error);
      } finally {
        this.sending = false;
        if (!this.closed) task.notify();
      }
    });
    cx.notify();
  }

  fileRow(t, project, file, checked, agent) {
    const key = fileKey(file), title = describeFile(project, file), preview = tr("Preview file") + " · " + title;
    const parts = file.path.split(/[/\\]/), name = parts.at(-1);
    const rule = developmentRule(file), pinned = rule && defaultRule(agent, file);
    const detail = !rule && (parts.length > 1 || project.target);
    const label = rule ? tr(rule.label) : /^skill\.md$/i.test(name) && parts.at(-2) ? parts.at(-2) : name;
    const pin = rule && tr(pinned ? "Remove from this CLI's defaults" : "Use by default for this CLI across projects") + " · " + label;
    return h_flex().flex_none().min_w(0).gap(4).items_center().tooltip(title)
      .child(Checkbox.new("context-file-" + key).tab_index(0).checked(checked).h(detail ? 40 : 30).px(4).flex_1().min_w(0).flex().gap(6).items_center()
        .rounded(5).cursor_pointer().hover(s => s.bg(t.hover)).accessibility_label(rule ? label : title)
        .on_change((value, cx) => { selectFile(project, agent, file, value); this.note = ""; cx.notify(); })
        .child(div().size(15).flex_none().flex().items_center().justify_center().rounded(3)
          .border_1().border_color(checked ? t.solid : t.dim)
          .when(checked, el => el.bg(t.solid).text_color(t.solid_foreground).child(icon("check", 12))))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(12.5).text_color(checked ? t.foreground : t.muted).child(label))
          .when(Boolean(detail), el => el.child(div().truncate().text_ellipsis_middle().text_size(11).text_color(t.dim).child(title)))))
      .when(Boolean(rule), el => el.child(Button.new("context-default-" + key).tab_index(0).size(24).flex_none().flex().items_center()
        .justify_center().rounded(4).text_size(16).text_color(pinned ? t.accent : t.muted).cursor_pointer().hover(s => s.bg(t.hover))
        .tooltip(pin).accessibility_label(pin).on_click((_e, cx) => {
          setDefaultRule(project, agent, file, !pinned);
          this.note = "";
          cx.notify();
        }).child(pinned ? "★" : "☆")))
      .child(Button.new("context-preview-" + key).tab_index(0).size(24).flex_none().flex().items_center().justify_center()
        .rounded(4).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover))
        .accessibility_label(preview).tooltip(preview).on_click((_e, cx) => this.openFile(project, file, cx))
        .child(svg("mods/workspace-chrome/file-text.svg").size(14)));
  }

  catalogRows(body, t, project, agent, selected, team, hint) {
    const filter = this.filter.value().trim().toLowerCase();
    const checked = new Set(selected.map(fileKey)), seen = new Set();
    const groups = [
      { label: "Development rules", files: developmentRules, hint: "✓ for this project · ★ by default for this CLI" },
      ...this.folders.map(folder => ({ id: folder, folder })),
      ...Object.entries(sources(project)).map(([id, label]) => ({ id, label })),
    ];
    // A folder may overlap the project, a profile or another search folder.
    // The checkbox, preview and launch must all refer to the same file.
    for (const group of groups) {
      group.files = (group.files ?? this.catalog[group.id] ?? []).filter(file => {
        const key = fileKey(file);
        if (seen.has(key) || (team && isRoleSkill(file))) return false;
        seen.add(key);
        return true;
      });
    }
    const extra = selected.filter(file => !seen.has(fileKey(file)));
    if (extra.length) groups.unshift({ label: "Added files", files: extra });
    let matches = 0;
    for (const { id, folder, label, files, hint: help } of groups) {
      if (team && id === "herdr") continue;
      const visible = filter ? files.filter(file => {
        const rule = developmentRule(file);
        return file.path.toLowerCase().includes(filter) || (rule && tr(rule.label).toLowerCase().includes(filter)) ||
          (absolutePath(filter) && contextPath(project, file).toLowerCase().includes(filter));
      }) : files;
      const loading = id && !this.catalog[id] && !this.errors[id];
      if (!visible.length && !this.errors[id] && !loading && (!folder || filter)) continue;
      if (folder) {
        const remove = tr("Stop searching this folder") + " · " + folder;
        body.child(h_flex().flex_none().min_w(0).gap(5).items_center().pt(4)
          .child(svg("mods/files/folder.svg").size(14).flex_none())
          .child(div().flex_1().min_w(0).truncate().tooltip(folder).font_medium().child(folder))
          .child(Button.new("context-remove-" + folder).tab_index(0).size(22).flex_none().flex().items_center()
            .justify_center().rounded(4).cursor_pointer().hover(s => s.bg(t.hover)).tooltip(remove).accessibility_label(remove)
            .on_click((_e, cx) => {
              setSearchFolder(project, folder, false);
              this.note = tr("Folder removed from search. Checked files stay selected.");
              cx.notify();
            }).child("×")));
      } else {
        const folded = !filter && this.folded.has(label);
        body.child(h_flex().id("context-group-" + label).h(28).px(4).gap(6).flex_none()
          .items_center().rounded(5).cursor_pointer().hover(s => s.bg(t.hover))
          .accessibility_label(tr(label)).when(!filter, el => el.on_click((_event, cx) => {
            if (folded) this.folded.delete(label);
            else this.folded.add(label);
            cx.notify();
          }))
          .when(!filter, el => el.child(icon(folded ? "chevron-right" : "chevron-down", 12).text_color(t.dim)))
          .child(div().min_w(0).truncate().text_size(12).font_semibold().child(tr(label)))
          .when(visible.length > 0, el => el.child(div().text_size(11).text_color(t.dim).child(String(visible.length)))));
        if (folded) { matches++; continue; }
      }
      if (help) body.child(hint(tr(help)));
      if (this.errors[id]) {
        const problem = this.errors[id];
        body.child(hint(problem.split("\n")[0]).truncate().tooltip(problem));
      } else if (loading || !visible.length) body.child(hint(tr(loading ? "Loading…" : "No matching instruction files.")));
      const limit = this.limits.get(id) ?? pageSize;
      for (const file of visible.slice(0, limit)) body.child(this.fileRow(t, project, file, checked.has(fileKey(file)), agent));
      if (visible.length > limit) body.child(button("context-more-" + id, tr("Show more") + " · " + (visible.length - limit),
        cx => { this.limits.set(id, limit + pageSize); cx.notify(); }));
      matches++;
    }
    if (!matches) body.child(hint(tr("No matching instruction files.")));
  }

  render(cx) {
    const t = theme(), project = this.fixed ?? contextProject();
    const key = project && projectKey(project);
    const chat = this.fixed ? null : activeChat();
    if (key !== this.key) {
      this.key = key;
      this.folded.clear();
      this.closePreview();
      this.filter.set_value("");
      this.refresh(project, cx);
    } else if (project && !checking()) this.syncFolders(project, cx);
    if (!this.fixed && chat?.address !== this.chatAddress) {
      this.chatAddress = chat?.address;
      if (agentPresets.some(agent => agent.id === chat?.id)) this.agent = chat.id;
    }
    const head = panelHeader(t)
      .child(div().flex_1().min_w(0).truncate().font_semibold().child(tr("Agent context")))
      .when(Boolean(project && !this.preview), el => el.child(
        iconButton(t, "context-refresh", tr("Refresh"), "↻", (_e, cx) => this.refresh(project, cx))))
      .child(this.overlay ? iconButton(t, "context-close", tr("Close"), icon("x"), () => closeOverlay(this.overlay)) : closePanel(t));
    const panel = v_flex().size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .when(!this.overlay, el => el.rounded(8).border_1().border_color(t.border)).child(head);
    const hint = text => div().flex_none().text_size(11.5).text_color(t.muted).child(text);
    if (!project) return panel.child(div().p(10).child(hint(tr("Open a project folder to choose context files."))));
    if (this.preview) {
      syncSyntax(this, cx, t, "editor");
      const title = describeFile(project, this.preview.file);
      return panel.child(h_flex().flex_none().p(6).items_center().gap(6)
        .child(iconButton(t, "context-back", tr("Back"), icon("chevron-left"), (_e, cx) => { this.closePreview(); cx.notify(); }))
        .child(div().flex_1().min_w(0).truncate().text_ellipsis_middle().tooltip(title).child(title)))
        .child(this.editor ? sourceEditor(this.editor).flex_1().min_h(0).w_full() : hint(this.preview.error || tr("Loading…")));
    }
    const agent = this.agent, inspected = chat?.id === agent ? chat : null;
    const team = this.team || teamChat(inspected);
    const selectable = file => !team || !isRoleSkill(file);
    const selected = selectedFiles(project, agent).filter(selectable);
    const remote = project.target || project.machine, path = this.filter.value();
    const serverPath = path.startsWith("~/") || (project.target ? path.startsWith("/") : absolutePath(path));
    const all = this.view === "all", history = this.view === "history";
    const findLabel = tr(remote ? "Find a file or enter a server path…" : "Find instruction file…");
    const location = [project.machine || project.target, project.folder].filter(Boolean).join(" · ");
    const body = v_flex().id("context-files").flex_1().min_h(0).overflow_y_scrollbar().p(9).gap(3);
    if (history) {
      const last = contextHistory(project, agent, inspected);
      if (!last.length) body.child(hint(tr(inspected ? "No context recorded for this tab." : "No context recorded for this agent yet.")));
      for (const row of last) {
        const label = ["Implementer", "Reviewer", "Tester"].includes(row.role) ? tr("Team configuration") + " · " : "";
        body.child(div().pt(4).font_medium().child(label + tr(row.role) + (row.round ? " " + row.round : "") +
          (row.address ? " · " + row.address : "")));
        const focus = reviewFocuses.find(item => item.id === row.focus);
        const details = [row.model !== "default" && row.model, row.effort !== "default" && row.effort,
          focus && tr(focus.label)].filter(Boolean);
        if (details.length) body.child(hint(details.join(" · ")));
        for (const file of row.files) body.child(hint(describeFile(project, file)));
        if (!row.files.length) body.child(hint(tr("No extra files selected.")));
      }
    } else if (all) {
      this.catalogRows(body, t, project, agent, selected, team, hint);
    } else {
      for (const file of selected) body.child(this.fileRow(t, project, file, true, agent));
      if (!selected.length) body.child(hint(tr("No extra files selected.")));
    }
    const tab = (id, label, view) => {
      const current = this.view === view;
      return Button.new(id).tab_index(0).h(30).px(4).flex_none().flex().items_center()
        .text_size(11.5).cursor_pointer().text_color(current ? t.accent : t.muted)
        .hover(style => style.text_color(t.foreground)).border_b(2).border_color(current ? t.accent : t.background)
        .accessibility_label(label).on_click((_e, cx) => { this.view = view; this.note = ""; cx.notify(); }).child(label);
    };
    return panel.child(v_flex().flex_none().px(12).pt(10).pb(7).gap(8).border_b(1).border_color(t.border)
      .child(div().min_w(0).truncate().text_ellipsis_middle().text_size(11).text_color(t.muted).tooltip(location).child(location))
      .child(h_flex().p(2).rounded(7).gap(2).items_center().bg(t.chrome).children(agentPresets.map(({ id, name }) =>
        Button.new("context-agent-" + id).tab_index(0).flex_auto().min_w(0).flex().h(28).px(3).items_center().justify_center()
          .rounded(5).text_size(12).cursor_pointer().accessibility_label(name).tooltip(name)
          .when(id === agent, el => el.bg(t.selected).text_color(t.foreground).font_semibold())
          .when(id !== agent, el => el.text_color(t.muted).hover(style => style.bg(t.hover).text_color(t.foreground)))
          .on_click((_e, cx) => { this.agent = id; this.note = ""; cx.notify(); })
          .child(div().min_w(0).truncate().child(name)))))
      .child(h_flex().flex_wrap().justify_between().gap(2)
        .child(tab("context-choose", tr("All files"), "all"))
        .child(tab("context-selected", tr("Selected") + " · " + selected.length, "selected"))
        .child(tab("context-last", tr(inspected ? "In this tab" : "Last handoff"), "history")))
      .when(all, el => el.child(searchField(t, this.filter, findLabel, "clear-context-filter", () => this.limits.clear()))))
      .child(body)
      .child(v_flex().flex_none().p(12).gap(8).border_t(1).border_color(t.border)
        .child(hint(tr(history ? "The CLI may also load instructions on its own." :
          team ? "Herdr assigns team skills automatically." : "Selected files apply to new launches of this agent.")))
        .when(Boolean(this.note), el => el.child(hint(this.note)))
        .child(h_flex().flex_wrap().gap(5)
          .when(all, el => el.child(button("context-add-folder", tr(remote ? "Server folder…" : "Add folder…"), cx => this.addFolder(project, cx))))
          .when(!project.machine && all, el => el.child(button("context-add", tr(project.target ? "Local file…" : "Add file…"), cx => this.pick(project, agent, cx, team))))
          .when(Boolean(remote && all && serverPath && instructionFile(path) && selectable({ path })), el =>
            el.child(button("context-add-path", tr("Add server file"), cx => this.addPath(project, agent, path, cx))))
          .when(Boolean(!history && selected.length && chat?.ready && chat.id === agent && !this.sending), el =>
            el.child(button("context-send", tr("Add to open chat"), cx => this.send(project, chat, cx))))));
  }
}
