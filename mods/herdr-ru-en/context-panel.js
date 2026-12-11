import { div, svg } from "gpui-kit";
import { Button, Checkbox, Editor, EditorState, h_flex, Input, InputState, v_flex } from "gpui-base";
import { agents, checking, closeOverlay, focused, hc, openOverlay, pickFiles, terminals, theme, window } from "herdr";
import {
  absolutePath, attachmentText, chatKey, checkLaunchProject, contextHistory, contextProject, contextPrompt, contextSelection, discoverFiles, fileKey,
  instructionFile, isRoleSkill, projectFileAtPath, projectKey, readContextFile, recordContext, resolveSelection,
  selectFile, selectedFiles, terminalReceipt,
} from "./context-files.js";
import { tr } from "./language.js";
import { reviewFocuses } from "./pipelines.js";
import { activeSpace, agentPresets, isDeepSeek, sshProjectInstructions } from "./projects.js";

const sources = { project: "Project files", herdr: "Herdr skills", user: "Personal files" };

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
    this.showLast = false;
    this.filter = InputState.new({});
    this.filter.on("change", (_e, cx) => cx.notify());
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
    const request = this.scan = {};
    this.catalog = {};
    this.errors = {};
    this.note = "";
    if (!project || checking()) return;
    const key = projectKey(project);
    for (const source of Object.keys(sources)) {
      cx.spawn(async task => {
        try {
          const files = await discoverFiles(project, source);
          if (this.scan === request && this.current(key)) this.catalog[source] = files;
        } catch (error) {
          if (this.scan === request && this.current(key)) this.errors[source] = error.message || String(error);
        } finally {
          if (this.scan === request && this.current(key)) task.notify();
        }
      });
    }
  }

  openFile(project, file, cx) {
    this.closePreview();
    const key = projectKey(project), request = this.preview = { file };
    cx.spawn(async task => {
      try {
        const text = await readContextFile(project, file);
        if (this.preview !== request || !this.current(key)) return;
        this.editor = EditorState.new({ language: "md", readonly: true, soft_wrap: true, line_numbers: false, value: text });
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
        const normalize = path => window()?.platform === "windows" ? path.replaceAll("\\", "/").toLowerCase() : path;
        let skipped = false;
        for (const path of paths.filter(instructionFile)) {
          if (team && isRoleSkill({ path })) { skipped = true; continue; }
          const file = project.target ? null : projectFileAtPath(project, path);
          const personal = this.catalog.user?.find(candidate => normalize(candidate.path) === normalize(path));
          selectFile(project, agent, file?.source === "project" ? file : personal ?? { source: "user", path }, true);
        }
        this.note = skipped ? tr("Herdr assigns team skills automatically.") :
          paths.every(instructionFile) ? "" : tr("Choose an AGENTS.md, AGENTS.override.md or SKILL.md file.");
      } catch (error) {
        if (this.current(key)) this.note = error.message || String(error);
      }
      if (this.current(key)) task.notify();
    });
  }

  addPath(project, agent, path, cx) {
    const key = projectKey(project), file = projectFileAtPath(project, path);
    cx.spawn(async task => {
      try {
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
    const key = fileKey(file), title = file.path, preview = tr("Preview file") + " · " + title;
    const parts = title.split(/[/\\]/), name = parts.at(-1), parent = parts.slice(0, -1).join("/");
    return h_flex().flex_none().min_w(0).gap(4).items_center().tooltip(title)
      .child(Checkbox.new("context-file-" + key).tab_index(0).checked(checked).h(parent ? 37 : 27).px(4).flex_1().min_w(0).flex().gap(6).items_center()
        .rounded(4).cursor_pointer().hover(s => s.bg(t.hover)).accessibility_label(title)
        .on_change((value, cx) => { selectFile(project, agent, file, value); this.note = ""; cx.notify(); })
        .child(div().size(15).flex_none().flex().items_center().justify_center().rounded(3)
          .border_1().border_color(checked ? t.accent : t.dim).text_color(t.accent).child(checked ? "✓" : ""))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(12).child(/^skill\.md$/i.test(name) && parent ? parts.at(-2) : name))
          .when(Boolean(parent), el => el.child(div().truncate().text_size(10.5).text_color(t.dim).child(title)))))
      .child(Button.new("context-preview-" + key).tab_index(0).size(24).flex_none().flex().items_center().justify_center()
        .rounded(4).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover))
        .accessibility_label(preview).tooltip(preview).on_click((_e, cx) => this.openFile(project, file, cx))
        .child(svg("mods/workspace-chrome/file-text.svg").size(14)));
  }

  render(cx) {
    const t = theme(), project = this.fixed ?? contextProject();
    const key = project && projectKey(project);
    const chat = this.fixed ? null : activeChat();
    if (key !== this.key) {
      this.key = key;
      this.closePreview();
      this.filter.set_value("");
      this.refresh(project, cx);
    }
    if (!this.fixed && chat?.address !== this.chatAddress) {
      this.chatAddress = chat?.address;
      if (agentPresets.some(agent => agent.id === chat?.id)) this.agent = chat.id;
    }
    const head = h_flex().h(36).px(10).gap(6).flex_none().items_center().border_b(1).border_color(t.border)
      .child(div().flex_1().font_medium().child(tr("Agent context")))
      .when(Boolean(project && !this.preview), el => el.child(button("context-refresh", tr("Refresh"), cx => this.refresh(project, cx))))
      .when(Boolean(this.overlay), el => el.child(button("context-close", tr("Close"), () => closeOverlay(this.overlay))));
    const panel = v_flex().size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13).child(head);
    const hint = text => div().flex_none().text_size(11.5).text_color(t.muted).child(text);
    if (!project) return panel.child(div().p(10).child(hint(tr("Open a project folder to choose context files."))));
    if (this.preview) {
      return panel.child(h_flex().flex_none().p(6).items_center().gap(6)
        .child(button("context-back", tr("Back"), cx => { this.closePreview(); cx.notify(); }))
        .child(div().flex_1().min_w(0).truncate().tooltip(this.preview.file.path).child(this.preview.file.path)))
        .child(this.editor ? Editor.new(this.editor).flex_1().min_h(0).w_full() : hint(this.preview.error || tr("Loading…")));
    }
    const agent = this.agent, inspected = chat?.id === agent ? chat : null;
    const team = this.team || teamChat(inspected);
    const selectable = file => !team || !isRoleSkill(file);
    const selected = selectedFiles(project, agent).filter(selectable), selectedKeys = new Set(selected.map(fileKey));
    const remote = project.target || project.machine, path = this.filter.value();
    const findLabel = tr(remote ? "Find a file or enter a server path…" : "Find instruction file…");
    const location = [project.machine || project.target, project.folder].filter(Boolean).join(" · ");
    const body = v_flex().id("context-files").flex_1().min_h(0).overflow_y_scrollbar().p(8).gap(5);
    if (this.showLast) {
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
        for (const file of row.files) body.child(hint(file.path));
        if (!row.files.length) body.child(hint(tr("No extra files selected.")));
      }
    } else {
      const filter = this.filter.value().trim().toLowerCase();
      for (const [source, label] of Object.entries(sources)) {
        if (team && source === "herdr") continue;
        const found = this.catalog[source] ?? [];
        const files = new Map([...selected.filter(file => file.source === source), ...found].map(file => [fileKey(file), file]));
        const visible = [...files.values()].filter(file => selectable(file) && file.path.toLowerCase().includes(filter));
        body.child(div().pt(5).font_medium().child(tr(label)));
        if (this.errors[source]) body.child(hint(this.errors[source]));
        else if (!visible.length) body.child(hint(tr(this.catalog[source] ? "No matching instruction files." : "Loading…")));
        for (const file of visible) body.child(this.fileRow(t, project, file, selectedKeys.has(fileKey(file)), agent));
      }
    }
    return panel.child(v_flex().flex_none().p(8).gap(6)
      .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).tooltip(location).child(location))
      .child(h_flex().flex_wrap().gap(4).children(agentPresets.map(({ id, name }) =>
        button("context-agent-" + id, name, cx => { this.agent = id; this.note = ""; cx.notify(); }, id === agent))))
      .child(h_flex().flex_wrap().gap(4)
        .child(button("context-choose", tr("Selected files") + " · " + selected.length, cx => { this.showLast = false; cx.notify(); }, !this.showLast))
        .child(button("context-last", tr(inspected ? "In this tab" : "Last handoff"), cx => { this.showLast = true; cx.notify(); }, this.showLast)))
      .when(!this.showLast, el => el.child(h_flex().h(28).relative().items_center().rounded(5).border_1().border_color(t.input)
        .when(!path, box => box.child(div().absolute().left(6).text_size(12).text_color(t.dim).child(findLabel)))
        .child(Input.new(this.filter).h_full().w_full().px(6).text_size(12).accessibility_label(findLabel)))))
      .child(body)
      .child(v_flex().flex_none().p(8).gap(6).border_t(1).border_color(t.border)
        .child(hint(tr(this.showLast ? "The CLI may also load instructions on its own." :
          team ? "Herdr assigns team skills automatically." : "Selected files apply to new launches of this agent.")))
        .when(Boolean(this.note), el => el.child(hint(this.note)))
        .child(h_flex().flex_wrap().gap(5)
          .when(!project.machine && !this.showLast, el => el.child(button("context-add", tr("Add file…"), cx => this.pick(project, agent, cx, team))))
          .when(Boolean(remote && !this.showLast && absolutePath(path) && instructionFile(path) && selectable({ path })), el =>
            el.child(button("context-add-path", tr("Add server file"), cx => this.addPath(project, agent, path, cx))))
          .when(Boolean(!this.showLast && selected.length && chat?.ready && chat.id === agent && !this.sending), el =>
            el.child(button("context-send", tr("Add to open chat"), cx => this.send(project, chat, cx))))));
  }
}
