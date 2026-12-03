import { div, svg } from "gpui-kit";
import { Button, Editor, EditorState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, notify, props, settings, theme } from "herdr";
import { tr } from "./language.js";
import { loadTerminalText, readTerminalText } from "./terminal-copy.js";

export default class CopyView {
  init(options, cx) {
    this.terminal = options?.terminal ?? null;
    this.title = options?.title || tr("Terminal");
    this.loading = false;
    this.closed = false;
    this.request = null;
    this.copiedKind = null;
    this.copiedUntil = 0;
    this.text = "";
    this.editor = null;
    this.handle = cx.focus_handle();

    const immediate = this.terminal ? readTerminalText(this.terminal) : null;
    if (immediate !== null) {
      this.applyText(immediate, cx);
    } else {
      this.reload(cx);
    }
  }

  applyText(text, cx) {
    if (this.closed) return;
    this.text = text ?? "";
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
    this.editor.focus();
    cx?.notify();
  }

  reload(cx) {
    if (!this.terminal || this.loading || this.closed) return;
    const immediate = readTerminalText(this.terminal);
    if (immediate !== null) {
      this.applyText(immediate, cx);
      return;
    }
    const request = {};
    this.request = request;
    this.loading = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const text = await loadTerminalText(this.terminal);
        if (this.closed || this.request !== request) return;
        this.applyText(text, cx);
      } finally {
        if (this.request === request) this.loading = false;
        if (!this.closed) cx.notify();
      }
    });
  }

  selectedText() {
    if (!this.editor) return "";
    const range = this.editor.selected_range();
    if (!range) return "";
    const start = Math.min(range.start, range.end);
    const end = Math.max(range.start, range.end);
    if (start === end) return "";
    return this.editor.value().slice(start, end);
  }

  flashCopied(kind, cx) {
    this.copiedKind = kind;
    this.copiedUntil = Date.now() + 1500;
    cx.notify();
    cx.timer.after(1550, cx => {
      if (this.copiedUntil <= Date.now()) {
        this.copiedKind = null;
        cx.notify();
      }
    });
  }

  copySelection(cx) {
    const selected = this.selectedText();
    if (!selected) {
      notify({ title: tr("Copy"), body: tr("Select text in the window first.") });
      return;
    }
    cx.write_to_clipboard(selected);
    this.editor?.focus();
    this.flashCopied("selection", cx);
  }

  copyAll(cx) {
    const all = this.editor ? this.editor.value() : this.text;
    if (!all) return;
    cx.write_to_clipboard(all);
    this.editor?.focus();
    this.flashCopied("all", cx);
  }

  close() {
    this.closed = true;
    this.request = null;
    this.editor?.release();
    this.editor = null;
    this.handle?.release();
    this.handle = null;
  }

  render(cx) {
    const t = theme();
    const font = settings();
    const copied = this.copiedUntil > Date.now() ? this.copiedKind : null;
    const actionBtn = (id, label, icon, accent, onClick) =>
      Button.new(id).tab_index(0).h(26).px(9).flex_none().flex().items_center().gap(5).rounded(6)
        .border_1().border_color(accent ? t.accent : t.border)
        .bg(accent ? t.selected : t.surface).text_color(t.foreground)
        .text_size(12).font_medium().cursor_pointer().hover(s => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(onClick)
        .when(Boolean(icon), el => el.child(svg(icon).size(13).flex_none().text_color(accent ? t.accent : t.muted)))
        .child(label);

    return v_flex()
      .id("copy-view")
      .track_focus(this.handle)
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_color(t.foreground)
      .on_key_down((e, _cx) => {
        if (e.key === "escape") closeOverlay(props()?.overlay);
      })
      .child(
        h_flex()
          .h(44)
          .flex_none()
          .px(14)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .child(svg("mods/workspace-chrome/file-text.svg").size(15).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(13.5).child(`${this.title} · ${tr("Copy text")}`))
          .child(actionBtn(
            "cv-copy-sel",
            copied === "selection" ? tr("Copied") : tr("Copy selection"),
            copied === "selection" ? "mods/workspace-chrome/check.svg" : "mods/herdr-ru-en/copy.svg",
            true,
            (_e, cx) => this.copySelection(cx),
          ))
          .child(actionBtn(
            "cv-copy-all",
            copied === "all" ? tr("Copied") : tr("Copy all"),
            copied === "all" ? "mods/workspace-chrome/check.svg" : "mods/herdr-ru-en/select-all.svg",
            false,
            (_e, cx) => this.copyAll(cx),
          ))
          .child(actionBtn(
            "cv-refresh",
            tr("Refresh"),
            null,
            false,
            (_e, cx) => this.reload(cx),
          ))
          .child(
            div()
              .id("cv-close")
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
              .on_click(() => closeOverlay(props()?.overlay))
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
            this.editor
              ? Editor.new(this.editor).font_family(font.font_family).text_size(font.font_size).size_full()
              : div().p(16).text_size(12.5).text_color(t.dim).child(this.loading ? tr("Loading…") : tr("No terminal text available.")),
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
          .child(div().truncate().child(tr("Drag to select and press Ctrl+C or Copy. In TUI chats, hold Shift while dragging to select directly.")))
          .child(div().flex_none().pl(10).child("Esc")),
      );
  }
}
