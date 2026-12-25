import { div, svg } from "gpui-kit";
import { Button, Editor, EditorState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, layout, openOverlay, props, run, settings, theme, window } from "herdr";
import { statusLabel, statusMark } from "./infographics.js";
import { tr } from "./language.js";
import { fetchSubagentLog } from "./subagents.js";
import { findBlock, programIcon } from "./workspace-ui.js";

const REFRESH_INTERVAL_MS = 3000;

export function openSubagentView(item, status) {
  if (!item?.implicit) return;
  openOverlay({
    mod: "herdr-ru-en",
    kind: "dialog",
    width: 760,
    height: 540,
    props: {
      part: "subagentView",
      client: item.implicit.client,
      id: item.implicit.id,
      name: item.name || item.implicit.id.slice(-8),
      role: item.implicit.role || "",
      agentPath: item.implicit.agentPath || "",
      parentTerminal: item.implicit.parentTerminal || null,
      parentPane: item.implicit.parentPane || null,
      program: item.program || null,
      status: status || item.status || "working",
    },
  });
}

function focusParent(pane, terminal) {
  if (findBlock(layout(), "stage")?.hidden) run("layout.hide", { id: "panel" });
  if (pane) run("pane.focus", { pane });
  else if (terminal) run("pane.focus", { terminal });
}

export default class SubagentView {
  init(options, cx) {
    this.client = options?.client || "";
    this.subagentId = options?.id || "";
    this.name = options?.name || this.subagentId.slice(-8) || tr("Subagent");
    this.role = options?.role || "";
    this.agentPath = options?.agentPath || "";
    this.parentTerminal = options?.parentTerminal || null;
    this.parentPane = options?.parentPane || null;
    this.program = options?.program || null;
    this.status = options?.status || "working";
    this.overlay = options?.overlay ?? null;
    this.loading = false;
    this.closed = false;
    this.request = null;
    this.text = "";
    this.editor = null;
    this.handle = cx.focus_handle();

    this.reload(cx);
    this.pollTimer = cx.timer.every(REFRESH_INTERVAL_MS, taskCx => {
      if (this.closed || window()?.visible === false) return;
      if (this.status === "working" || this.status === "blocked") this.reload(taskCx, { silent: true });
    });
  }

  applyLog(text, status, cx) {
    if (this.closed) return;
    if (status && status !== "unknown") this.status = status;
    const nextText = text ?? "";
    if (this.editor && nextText === this.text) {
      cx?.notify();
      return;
    }
    this.text = nextText;
    const font = settings();
    if (!this.editor) {
      this.editor = EditorState.new({
        language: "txt",
        readonly: true,
        soft_wrap: true,
        line_numbers: false,
        folding: false,
        font_family: font.font_family,
        font_size: font.font_size,
        value: this.text,
      });
    } else {
      this.editor.set_value(this.text);
    }
    const end = this.text.length;
    this.editor.set_selected_range({ start: end, end });
    cx?.notify();
  }

  reload(cx, { silent = false } = {}) {
    if (!this.client || !this.subagentId || this.loading || this.closed) return;
    const request = {};
    this.request = request;
    this.loading = true;
    if (!silent) cx.notify();
    cx.spawn(async taskCx => {
      try {
        const result = await fetchSubagentLog(this.client, this.subagentId);
        if (this.closed || this.request !== request) return;
        this.applyLog(result.text, result.status, taskCx);
      } finally {
        if (this.request === request) this.loading = false;
        if (!this.closed) taskCx.notify();
      }
    });
  }

  goToParent() {
    closeOverlay(this.overlay ?? props()?.overlay);
    focusParent(this.parentPane, this.parentTerminal);
  }

  close() {
    this.closed = true;
    this.request = null;
    this.pollTimer?.cancel?.();
    this.pollTimer = null;
    this.editor?.release();
    this.editor = null;
    this.handle?.release();
    this.handle = null;
  }

  render() {
    const t = theme();
    const font = settings();
    const pic = programIcon(this.program, 15, t.foreground);
    const clientName = this.client === "codex" ? "Codex" : this.client === "agy" ? "Antigravity" : this.client;
    const meta = [clientName, this.role, this.agentPath, this.subagentId ? this.subagentId.slice(-8) : ""]
      .filter(Boolean).join(" · ");
    const actionBtn = (id, label, accent, onClick) =>
      Button.new(id).tab_index(0).h(26).px(9).flex_none().flex().items_center().gap(5).rounded(6)
        .border_1().border_color(accent ? t.accent : t.border)
        .bg(accent ? t.selected : t.surface).text_color(t.foreground)
        .text_size(12).font_medium().cursor_pointer().hover(s => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(onClick)
        .child(label);

    return v_flex()
      .id("subagent-view")
      .track_focus(this.handle)
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_color(t.foreground)
      .on_key_down((e, _cx) => {
        if (e.key === "escape") closeOverlay(this.overlay ?? props()?.overlay);
      })
      .child(
        h_flex()
          .h(46)
          .flex_none()
          .px(14)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .when(Boolean(pic), el => el.child(pic))
          .child(
            v_flex().flex_1().min_w(0).gap(1)
              .child(div().truncate().font_semibold().text_size(13.5).child(this.name))
              .when(Boolean(meta), el => el.child(div().truncate().text_size(11).text_color(t.muted).child(meta))),
          )
          .child(
            h_flex().flex_none().gap(5).items_center().pr(4)
              .child(statusMark(t, this.status))
              .child(div().text_size(11.5).text_color(this.status === "idle" ? t.dim : (t[this.status] ?? t.muted))
                .child(statusLabel(this.status))),
          )
          .when(Boolean(this.parentPane || this.parentTerminal), el => el.child(
            actionBtn("sv-parent", tr("Parent terminal"), true, () => this.goToParent()),
          ))
          .child(actionBtn("sv-refresh", tr("Refresh"), false, (_e, cx) => this.reload(cx)))
          .child(
            div()
              .id("sv-close")
              .size(26)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .text_color(t.dim)
              .cursor_pointer()
              .hover(s => s.bg(t.hover).text_color(t.foreground))
              .tooltip(tr("Close"))
              .on_click(() => closeOverlay(this.overlay ?? props()?.overlay))
              .child(svg("mods/pane/close.svg").size(13)),
          ),
      )
      .child(
        div()
          .flex_1()
          .min_h(0)
          .w_full()
          .bg(t.background)
          .child(
            this.editor && this.text
              ? Editor.new(this.editor).font_family(font.font_family).text_size(font.font_size).size_full()
              : div().p(16).text_size(12.5).text_color(t.dim).child(
                this.loading ? tr("Loading…") : tr("No subagent activity recorded yet."),
              ),
          ),
      )
      .child(
        h_flex()
          .h(30)
          .flex_none()
          .px(14)
          .items_center()
          .justify_between()
          .border_t(1)
          .border_color(t.border)
          .bg(t.chrome)
          .text_size(11.5)
          .text_color(t.dim)
          .child(div().truncate().child(tr("Read-only log of a subagent running inside its parent CLI.")))
          .child(div().flex_none().pl(10).child("Esc")),
      );
  }
}
