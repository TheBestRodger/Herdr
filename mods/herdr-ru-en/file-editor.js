import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { layout, settings, theme, window, writeTextFile } from "herdr";
import { tr } from "./language.js";
import { projectRead } from "./ssh.js";
import { fileHeading, findBlock, icon } from "./workspace-ui.js";
import { FindInFile } from "./file-search.js";
import { sourceEditor, sourceState, syncSyntax } from "./source-view.js";
import { attachEditor, bindEditor, checkOwner, detachEditor, finishClose, markDocumentSaved, markEdited, ownsDocument, requestClose } from "./editor-tabs.js";

const byteLimit = 1 << 20;

function documentTarget({ cwd, on, path }) {
  const windows = /^(?:[a-z]:[/\\]|\\\\|\/\/)/i.test(cwd);
  if (typeof cwd !== "string" || (!windows && !cwd.startsWith("/")) || cwd.includes("\0") ||
      typeof path !== "string" || path.includes("\0") || path.split("/").some(part => !part || part === "." || part === "..") ||
      (windows && /[\\:]/.test(path)) || (on != null && (typeof on !== "string" || !on || on === "ssh:"))) {
    throw new Error(tr("Invalid file path"));
  }
  const separator = cwd.endsWith("/") || (windows && cwd.endsWith("\\")) ? "" : "/";
  return { file: cwd + separator + path, identity: JSON.stringify([cwd, on ?? null, path]) };
}

function invalidText() {
  return new Error(tr("Only UTF-8 text files up to 1 MiB can be edited"));
}

function checkText(raw) {
  if (typeof raw !== "string" || raw.length > byteLimit || /[\0\uFFFD\uD800-\uDFFF]/u.test(raw)) throw invalidText();
  if (raw.length <= byteLimit / 3) return;
  let bytes = 0;
  for (const char of raw) {
    const cp = char.codePointAt(0);
    bytes += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
    if (bytes > byteLimit) throw invalidText();
  }
}

function snapshot(raw, identity, readOnly, defaultEol = "\n") {
  checkText(raw);
  const bom = raw.startsWith("\uFEFF");
  const eol = raw.match(/\r\n?|\n/)?.[0] ?? defaultEol;
  const text = raw.slice(bom ? 1 : 0).replace(/\r\n?/g, "\n");
  return { identity, raw, text, bom, eol, readOnly };
}

export async function loadDocument(location) {
  const { file, identity } = documentTarget(location);
  let raw;
  try { raw = await projectRead(file, { on: location.on }); }
  catch { throw new Error(tr("Cannot preview this file (binary, too large, or unreadable)")); }
  if (raw == null) throw new Error(tr("This file is no longer available"));
  return snapshot(raw, identity, location.on != null);
}

function encodeDocument(document, text) {
  if (typeof text !== "string" || text.length > byteLimit) throw invalidText();
  let body = text.replace(/\r\n?/g, "\n");
  if (document.raw.includes("\r") && /[\r\n]/.test(document.raw.replaceAll(document.eol, ""))) {
    const endings = document.raw.matchAll(/\r\n?|\n/g);
    body = body.replace(/\n/g, () => endings.next().value?.[0] ?? document.eol);
  } else if (document.eol !== "\n") body = body.replaceAll("\n", document.eol);
  return (document.bom ? "\uFEFF" : "") + body;
}

export async function recoverDocument(location, draft) {
  if (draft.pending !== undefined) {
    try {
      const current = await loadDocument(location);
      if (current.raw === encodeDocument(draft.document, draft.pending)) return current;
    } catch {}
  }
  return draft.document;
}

export async function saveDocument(location, document, text) {
  const { file, identity } = documentTarget(location);
  if (location.on != null || document?.readOnly) throw new Error(tr("Remote files are read-only"));
  if (identity !== document?.identity || typeof document.raw !== "string") throw new Error(tr("Invalid file path"));
  const next = snapshot(encodeDocument(document, text), identity, false, document.eol);
  if (next.raw === document.raw) return document;
  try {
    await writeTextFile(file, next.raw, document.raw);
  } catch {
    const current = await projectRead(file).catch(() => document.raw);
    if (current !== document.raw) throw Object.assign(new Error(tr("File changed on disk")), { conflict: true });
    throw new Error(tr("Could not save file"));
  }
  return next;
}

let bound = false;
function bindKeys(cx) {
  if (bound) return;
  const context = "HerdrSourceEditor || (HerdrSourceEditor > Input)";
  const keys = [];
  for (const modifier of window()?.platform === "macos" ? ["ctrl", "cmd"] : ["ctrl"]) {
    for (const [action, chords] of [
      ["herdr_file_save", ["s", "ы"]], ["herdr_find_in_file", ["f", "а"]],
      ["herdr_file_close", ["w", "ц", "shift-w"]], ["herdr_file_close_pane", ["shift-x"]],
    ]) {
      for (const chord of chords) keys.push({ keystroke: modifier + "-" + chord, action, context });
    }
  }
  keys.push({ keystroke: "enter", action: "herdr_find_next", context: "HerdrSourceFind > Input" },
    { keystroke: "shift-enter", action: "herdr_find_previous", context: "HerdrSourceFind > Input" });
  cx.bind_keys(keys);
  bound = true;
}

function control(t, id, label, content, click, active = false) {
  return h_flex().id("editor-" + id).h(26).px(7).gap(5).flex_none().items_center().justify_center()
    .rounded(6).text_size(12).font_medium().text_color(active ? t.accent : t.muted)
    .when(active, el => el.bg(t.selected))
    .tooltip(label).accessibility_label(label)
    .when(Boolean(click), el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => click(cx)))
    .when(!click, el => el.text_color(t.dim))
    .child(content);
}

export default class FileEditor {
  init(place, cx) {
    this.place = place;
    this.focus = cx.focus_handle();
    bindKeys(cx);
    const { entry, draft } = attachEditor(place);
    this.entry = entry;
    this.draft = draft;
    this.wrap = false;
    this.load(cx, place.range);
  }

  close() {
    this.closed = true;
    const draft = this.code && !this.entry.discarded && (this.entry.saving || this.code.value() !== this.document.text)
      ? { document: this.document, text: this.code.value(), range: this.code.selected_range(), pending: this.pending } : this.draft;
    detachEditor(this.entry, draft);
    this.closeFind();
    this.code?.release();
    this.focus.release();
  }

  select(range) {
    if (range && Number.isInteger(range.start) && Number.isInteger(range.end)) {
      const length = this.code.value().length;
      const clamp = offset => Math.max(0, Math.min(length, offset));
      this.code.set_selected_range({ start: clamp(range.start), end: clamp(range.end) });
    }
    this.code.focus();
  }

  install(document, text, range) {
    const indent = /^[ \t]+(?=\S)/m.exec(text)?.[0];
    const code = sourceState(this.place.path, {
      value: text, line_numbers: true, folding: true, readonly: document.readOnly, soft_wrap: this.wrap,
      tab_size: indent?.length === 4 ? 4 : 2, hard_tabs: indent?.startsWith("\t") ?? false,
    }, (state, cx) => {
      if (this.closed || state !== this.code) return;
      this.closeFind();
      this.restored = this.copied = false;
      markEdited(this.entry, state.value() !== this.document.text);
      cx.notify();
    });
    this.closeFind();
    this.code?.release();
    this.document = document;
    this.code = code;
    this.select(range);
    markEdited(this.entry, text !== document.text);
  }

  load(cx, range) {
    if (this.loading || this.entry.saving) return;
    this.loading = true;
    this.confirmReload = false;
    const original = this.code?.value();
    this.error = null;
    cx.spawn(async task => {
      try {
        // The first task can run inside tab.new, before the new tab is published.
        // Yield once even if the window isn't drawing (for example while minimized).
        if (!this.entry.tab) {
          await task.sleep(1);
          if (this.closed) return;
          bindEditor(this.entry);
        }
        this.waitingForOwner = !this.code;
        checkOwner(this.entry);
        this.waitingForOwner = false;
        const draft = this.draft;
        const document = draft ? await recoverDocument(this.place, draft) : await loadDocument(this.place);
        // Keep typing possible even during slow I/O. Never drop edits that arrived later.
        if (this.closed || original !== this.code?.value()) return;
        this.install(document, draft?.text ?? document.text, draft?.range ?? range);
        this.draft = null;
        this.restored = Boolean(draft && this.entry.dirty);
        this.conflict = false;
      } catch (error) {
        this.error = error.message;
      } finally {
        this.loading = false;
        if (!this.closed) task.notify();
      }
    });
    cx.notify();
  }

  reload(cx, confirmed = false) {
    if (this.entry.close) return;
    if (this.entry.dirty && !confirmed) {
      this.confirmReload = true;
      cx.notify();
    } else this.load(cx, this.code?.selected_range());
  }

  save(cx) {
    const entry = this.entry;
    if (this.loading || entry.saving || !this.document || this.document.readOnly) return;
    if (!entry.dirty) return finishClose(entry);
    this.error = null;
    this.confirmReload = this.copied = false;
    entry.saving = true;
    this.pending = this.code.value();
    cx.spawn(async task => {
      try {
        checkOwner(entry);
        const document = await saveDocument(this.place, this.document, this.pending);
        if (this.closed) return;
        this.document = document;
        this.conflict = this.restored = false;
        entry.dirty = this.code.value() !== document.text;
        markDocumentSaved(this.place, this.place.path);
      } catch (error) {
        this.conflict = Boolean(error.conflict);
        this.error = error.message;
      } finally {
        entry.saving = false;
        this.pending = undefined;
        if (!this.closed) {
          task.notify();
          if (!this.error) finishClose(entry);
        }
      }
    });
    cx.notify();
  }

  openFind(cx) {
    if (!this.code) return;
    this.find ??= new FindInFile(this);
    this.find.focus(cx);
  }

  closeFind(cx) {
    this.find?.close();
    this.find = null;
    if (cx) { this.code?.focus(); cx.notify(); }
  }

  cancel(cx) {
    this.entry.close = null;
    this.confirmReload = false;
    this.code?.focus();
    cx.notify();
  }

  toolbar(t) {
    const busy = this.loading || this.entry.saving;
    const shortcut = window()?.platform === "macos" ? "⌘" : "Ctrl+";
    const saveLabel = tr("Save") + " (" + shortcut + "S)";
    const enabled = this.entry.dirty && !busy;
    return h_flex().flex_none().gap(3).items_center()
      .child(control(t, "find", tr("Find in file") + " (" + shortcut + "F)", icon("search"),
        cx => this.openFind(cx), Boolean(this.find)))
      .child(control(t, "wrap", tr("Word wrap"), "↩", cx => {
        this.wrap = !this.wrap;
        this.code.set_soft_wrap(this.wrap);
        this.code.focus();
        cx.notify();
      }, this.wrap))
      .child(control(t, "reload", tr("Reload from disk"), "↻", busy || this.entry.close ? null : cx => this.reload(cx)))
      .when(!this.document?.readOnly, el => el
        .child(div().w(1).h(15).flex_none().bg(t.border))
        .child(control(t, "save", saveLabel, this.compact ? "✓" : tr(this.entry.saving ? "Saving…" : "Save"),
          enabled ? cx => this.save(cx) : null, enabled)
          .when(!this.compact && !this.entry.saving && enabled, button => button.child(div().text_size(10).child(shortcut + "S")))));
  }

  confirmation(t) {
    const close = this.entry.close;
    const discard = tr(close ? "Don't save" : "Discard edits");
    const question = close?.command === "window.close" ? "Save before closing the window?"
      : close?.command === "space.close" ? "Save before closing the project?"
      : close ? "Save before closing?" : "Discard edits and reload?";
    return v_flex().px(10).py(7).gap(5).flex_none().border_b(1).border_color(t.border)
      .child(div().text_color(t.blocked).whitespace_normal().child(tr(question)))
      .child(h_flex().gap(4).flex_wrap()
        .when(Boolean(close) && this.entry.dirty, el => el.child(control(t, "confirm-save", tr("Save"), tr("Save"), cx => this.save(cx), true)))
        .child(control(t, "discard", discard, discard, cx => close ? finishClose(this.entry, true) : this.reload(cx, true)))
        .child(control(t, "cancel", tr("Cancel"), tr("Cancel"), cx => this.cancel(cx))));
  }

  status(t) {
    const { readOnly, bom, eol } = this.document;
    const mode = this.entry.saving ? "Saving…" : readOnly ? "Remote files are read-only"
      : this.restored ? "Draft restored" : this.entry.dirty ? "Unsaved changes" : "Saved";
    const color = this.entry.dirty ? t.blocked : readOnly ? t.muted : t.done;
    const ending = eol === "\r\n" ? "CRLF" : eol === "\r" ? "CR" : "LF";
    const format = [this.place.path.match(/\.([^./]+)$/)?.[1].toUpperCase() ?? "TXT", bom ? "UTF-8 BOM" : "UTF-8", ending].join("  ");
    return h_flex().h(36).pl(12).pr(6).gap(8).flex_none().items_center()
      .border_t(1).border_color(t.border).text_size(11.5).text_color(t.dim)
      .child(div().size(6).flex_none().rounded(3).bg(color))
      .child(div().id("editor-status").min_w(0).truncate().text_color(color).tooltip(tr(mode) + " · " + format)
        .child(tr(readOnly && this.compact ? "Read-only" : mode)))
      .when(!this.compact, el => el.child(div().min_w(0).truncate().text_color(t.dim).child(format)))
      .child(div().flex_1()).child(this.toolbar(t));
  }

  render(cx) {
    const t = theme(), font = settings();
    syncSyntax(this, cx, t);
    const entry = this.entry;
    // The usual layout already has the path in the pane header. Keep it
    // inside the editor in other layouts or when the header is hover-only.
    const header = findBlock(layout(), "main")?.content?.pane?.header;
    const framed = header?.content?.mod === "herdr-ru-en" &&
      header.content.props?.part === "pane" && header.reveal !== "hover";
    // Herdr redraws when it publishes a new project/tab snapshot. Reconnect then,
    // without polling or replacing the current text and selection.
    if ((!entry.tab || this.waitingForOwner) && !this.binding) {
      this.binding = true;
      cx.spawn(async task => {
        this.binding = false;
        if (this.closed) return;
        bindEditor(entry);
        if (this.waitingForOwner && ownsDocument(entry)) this.load(task, this.place.range);
      });
    }
    if (entry.jump && this.code) {
      const { range } = entry.jump;
      entry.jump = null;
      cx.spawn(async task => {
        if (this.closed) return;
        this.closeFind();
        this.select(range);
        task.notify();
      });
    }
    const action = fn => (_e, cx) => { cx.stop_propagation(); fn(cx); };
    return v_flex().id("file-editor").size_full().min_w(0).min_h(0).overflow_hidden()
      .bg(t.background).text_color(t.foreground).text_size(13).track_focus(this.focus)
      .on_size_change((size, cx) => {
        const compact = size.width / font.zoom < 448;
        if (this.compact !== compact) { this.compact = compact; cx.notify(); }
      })
      .key_context(this.find ? "HerdrSourceEditor HerdrSourceFind" : "HerdrSourceEditor")
      .on_action("herdr_file_save", action(cx => this.save(cx)))
      .on_action("herdr_find_in_file", action(cx => this.openFind(cx)))
      .when(Boolean(entry.pane), el => el
        .on_action("herdr_file_close", action(() => requestClose("tab.close", { id: entry.tab })))
        .on_action("herdr_file_close_pane", action(() => requestClose("pane.close", { pane: entry.pane }))))
      .when(Boolean(this.find), el => el
        .on_action("herdr_find_next", action(cx => this.find.move(1, cx)))
        .on_action("herdr_find_previous", action(cx => this.find.move(-1, cx))))
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        if (entry.close || this.confirmReload) this.cancel(cx);
        else if (this.find) this.closeFind(cx);
        else return;
        cx.stop_propagation();
      })
      .when(!framed, el => el.child(h_flex().h(34).flex_none().px(10).items_center().border_b(1).border_color(t.border)
        .child(fileHeading(t, this.place))))
      .when(Boolean(this.error), el => el.child(v_flex().px(10).py(7).gap(4).flex_none()
        .child(div().text_color(t.blocked).whitespace_normal()
          .child(this.conflict ? tr("File changed on disk") + ". " + tr("Your edits are still in this tab.") : this.error))
        .when(!this.code, el => el.child(control(t, "retry", tr("Retry"), tr("Retry"), cx => this.load(cx), true)))
        .when(this.conflict, el => el.child(h_flex().flex_wrap().gap(4)
          .child(control(t, "copy", tr("Copy"), tr(this.copied ? "Copied" : "Copy"), cx => {
            cx.write_to_clipboard(this.code.value());
            this.copied = true;
            cx.notify();
          }))
          .when(!entry.close && !this.confirmReload, el => el.child(control(t, "read-disk", tr("Reload from disk"), tr("Reload from disk"), cx => this.reload(cx))))))))
      .when(!entry.saving && Boolean(entry.close || this.confirmReload), el => el.child(this.confirmation(t)))
      .when(this.loading, el => el.child(div().px(12).py(6).text_color(t.dim).child(tr("Loading file…"))))
      .when(Boolean(this.find), el => el.child(this.find.render(t)))
      .when(Boolean(this.code), el => el
        .child(sourceEditor(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0))
        .child(this.status(t)));
  }
}
