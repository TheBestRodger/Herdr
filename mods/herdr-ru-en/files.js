// Derived from Herdr App 0.1.18, defaults/mods/files/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { tr } from "./language.js";
import { closePanel, icon, iconButton, isPanelVisible, panelHeader } from "./workspace-ui.js";
// A lazy file browser for the selected project's folder, with bounded read-only previews.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { projectLocation as location } from "./projects.js";
import { watchFolder, theme, settings, window, props, shared, setShared } from "herdr";
import { pathBatches, projectExec as exec, projectRead as readTextFile, sshHost } from "./ssh.js";
import { listDirectories } from "./directory-list.js";
import { FileSearch, FindInFile, searchRequestKey } from "./file-search.js";
import { locateHit, readSearchExcerpt } from "./project-search.js";
import { documentRevision, openEditor } from "./editor-tabs.js";
import { sourceEditor, sourceState, syncSyntax } from "./source-view.js";
import { repoStatus } from "./repo-status.js";

const key = () => JSON.stringify(location());
const PER_FOLDER = 500, TOTAL = 5000, PREVIEW_LIMIT = 400000;
const findAction = "herdr_find_in_file";
const nextMatch = "herdr_find_next", previousMatch = "herdr_find_previous";
let findKeysBound = false;

// Local watches return absolute paths. Keep original spellings for display and exec.
const pathKey = (path, windows) => windows ? path.replace(/\\/g, "/").toLowerCase() : path;

function editorRange(code, truncated) {
  const selection = code.selected_range();
  if (!selection || (!selection.start && !selection.end)) return null;
  // The editable buffer uses LF and no BOM. Do not count the preview's “\n…” suffix.
  const text = code.value();
  const offset = index => text.slice(0, truncated ? Math.min(PREVIEW_LIMIT, index) : index)
    .replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").length;
  const start = offset(selection.start), end = selection.end === selection.start ? start : offset(selection.end);
  return start || end ? { start, end } : null;
}

export default class Files {
  init(_props, cx) {
    this.saved = new Map();
    this.focus = cx.focus_handle();
    if (!findKeysBound && typeof cx.bind_keys === "function") {
      // Match the native editor/input's context depth so its own Ctrl+F yields to this bar.
      const preview = "HerdrFilePreview || (HerdrFilePreview > Input)", find = "HerdrFileFind > Input";
      cx.bind_keys([
        { keystroke: "ctrl-f", action: findAction, context: preview },
        { keystroke: "ctrl-а", action: findAction, context: preview },
        ...(window()?.platform === "macos" ? [
          { keystroke: "cmd-f", action: findAction, context: preview },
          { keystroke: "cmd-а", action: findAction, context: preview },
        ] : []),
        { keystroke: "enter", action: nextMatch, context: find },
        { keystroke: "shift-enter", action: previousMatch, context: find },
      ]);
      findKeysBound = true;
    }
    this.search = new FileSearch(this, cx);
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  close() {
    this.context?.watch?.pending?.cancel();
    this.context = null;
    this.search.close();
    this.closeFind();
    this.focus.release();
    this.code?.release();
    this.code = null;
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || !isPanelVisible("files") || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            this.changedFolders(paths, context);
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return Boolean(context) && this.context === context && key() === context.key;
  }

  changedFolders(paths, context) {
    const root = pathKey(context.cwd, context.windows).replace(/\/+$/, "");
    const open = new Map([["", ""]]);
    for (const folder of this.folders) open.set(pathKey(folder, context.windows), folder);
    for (const path of paths) {
      const absolute = pathKey(path, context.windows).replace(/\/+$/, "");
      if (!absolute.startsWith(root + "/")) {
        context.listAll = true; // The watcher reports the root when events overflow.
        return;
      }
      const file = absolute.slice(root.length + 1), slash = file.lastIndexOf("/");
      const parent = slash < 0 ? "" : file.slice(0, slash);
      if (open.has(parent)) context.dirtyFolders.add(open.get(parent));
      if (open.has(file)) context.dirtyFolders.add(open.get(file));
    }
  }

  forgetFolder(path) {
    for (const folder of [path, ...this.folders]) {
      if (path && folder !== path && !folder.startsWith(path + "/")) continue;
      this.entryCount -= this.entries.get(folder)?.length ?? 0;
      this.entries.delete(folder);
      this.folders.delete(folder);
      this.pending.delete(folder);
      this.limitedFolders.delete(folder);
      this.folderErrors.delete(folder);
    }
  }

  applyListing(path, result) {
    if (result.missing) {
      this.forgetFolder(path);
      if (!path) this.folderErrors.set(path, tr("Cannot list this folder"));
      return;
    }
    if (result.error) {
      this.folderErrors.set(path, result.error);
      return;
    }
    this.folderErrors.delete(path);
    const entries = result.entries, previous = this.entries.get(path) ?? [];
    if (entries.length <= PER_FOLDER) {
      const directories = new Set(entries.filter(entry => entry.dir).map(entry => entry.name));
      for (const entry of previous) {
        if (!entry.dir || directories.has(entry.name)) continue;
        const child = path ? path + "/" + entry.name : entry.name;
        if (this.folders.has(child)) this.forgetFolder(child);
      }
    }
    const used = this.entryCount - previous.length;
    const visible = entries.slice(0, Math.min(PER_FOLDER, TOTAL - used))
      .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    this.entries.set(path, visible);
    this.entryCount = used + visible.length;
    if (entries.length > visible.length) this.limitedFolders.add(path);
    else this.limitedFolders.delete(path);
  }

  async loadFolders(paths, context) {
    for (const batch of pathBatches(paths, 16)) {
      if (!this.current(context)) return;
      const active = batch.filter(path => !path || this.folders.has(path));
      if (!active.length) continue;
      const pending = this.pending;
      for (const path of active) pending.set(path, active);
      try {
        const groups = await listDirectories(active, context);
        if (!this.current(context)) return;
        active.forEach((path, i) => {
          if (pending.get(path) === active) this.applyListing(path, groups[i]);
        });
      } finally {
        for (const path of active) if (pending.get(path) === active) pending.delete(path);
      }
    }
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.search.active ? null : this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.search.reset();
      this.context = { key: next, cwd, on, windows: !on && window()?.platform === "windows",
        dirtyAt: 0, dirtyFolders: new Set(), listAll: true };
      this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Map(); this.entryCount = 0; this.folderErrors = new Map(); this.limitedFolders = new Set();
      this.marks = {}; this.show(null); this.error = null;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    const minPoll = sshHost(on) ? 30000 : 10000;
    context.catchUp = false;
    context.pollAt = context.watchAt = now + minPoll;
    this.loading = true;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        // Poll remote/unwatched folders. A periodic full local pass also covers missed events.
        const full = context.listAll || !context.watch || now >= (context.fullListAt ?? 0);
        const folders = full ? ["", ...this.folders] : [...context.dirtyFolders];
        context.dirtyFolders.clear();
        context.listAll = false;
        if (full) context.fullListAt = now + 60000;
        await this.loadFolders(folders, context);
        if (!this.current(context)) return;
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[pathKey(`${root}/${entry.slice(3)}`, context.windows)] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (!context.listAll && !context.dirtyFolders.size && context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.error = null;
      } catch (e) {
        if (this.current(context)) { context.listAll = true; this.error = String(e); }
      }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      this.forgetFolder(path);
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        cx.spawn(async cx => {
          try { await this.loadFolders([path], context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  openFind(cx) {
    if (!this.code) return;
    if (this.fullText !== null) {
      const range = this.code.selected_range();
      this.code.set_value(this.fullText);
      if (range) {
        this.code.set_selected_range({
          start: Math.min(range.start, PREVIEW_LIMIT),
          end: Math.min(range.end, PREVIEW_LIMIT),
        });
      }
      this.fullText = null;
    }
    this.find ??= new FindInFile(this);
    this.find.focus(cx);
  }

  closeFind(cx) {
    this.find?.close();
    this.find = null;
    if (cx) { this.code?.focus(); cx.notify(); }
  }

  selectHit(hit, excerpt) {
    const range = excerpt === undefined
      ? locateHit(this.code.value(), hit, this.excerptLine || 1)
      : locateHit(excerpt, hit, hit.line);
    if (!range) return false;
    if (excerpt !== undefined) {
      this.code.set_value(excerpt);
      this.excerptLine = hit.line;
    }
    this.hit = hit;
    this.code.set_selected_range(range);
    this.previewNote = this.excerptLine ? "Showing an excerpt from the matched line." : null;
    return true;
  }

  show(path, cx, hit = null, refreshing = false) {
    this.closeFind();
    this.code?.release(); this.code = null; this.file = path; this.fileError = null;
    this.hit = hit;
    this.excerptLine = null;
    this.fullText = null;
    this.previewNote = null;
    const request = this.previewRequest = {};
    if (!path || !cx) return;
    this.previewRevision = documentRevision(location(), path);
    const context = this.context, root = this.root, on = this.on;
    const current = () => this.previewRequest === request && this.current(context);
    cx.spawn(async cx => {
      try {
        let text;
        try { text = await readTextFile(`${root}/${path}`, { on }); }
        catch (error) { if (!hit) throw error; }
        let excerpt = false;
        if (hit && text == null && current()) {
          text = await readSearchExcerpt(context, path, hit.line);
          excerpt = text !== null;
        }
        if (!current()) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        this.excerptLine = excerpt ? hit.line : null;
        this.fullText = !hit && text.length > PREVIEW_LIMIT ? text : null;
        this.code = sourceState(path, { readonly: true, line_numbers: !excerpt,
          value: this.fullText ? text.slice(0, PREVIEW_LIMIT) + "\n…" : text,
        });
        if (hit && !this.selectHit(hit)) this.previewNote = "The file has changed. Run the search again.";
        if (!refreshing && (hit || this.focus.is_focused())) this.code.focus();
      } catch { if (current()) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { if (current()) cx.notify(); }
    });
  }

  editorButton(path, t, label, preview = false) {
    const context = this.context;
    return h_flex().id(preview ? "files-edit" : "open-file-" + path)
      .h(26).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
      .tooltip(label).accessibility_label(label)
      .on_click((_e, cx) => {
        if (!preview) cx.stop_propagation();
        if (!this.current(context)) return;
        if (preview && (this.file !== path || !this.code || this.excerptLine)) return;
        openEditor(location(), path, preview ? editorRange(this.code, this.fullText !== null) : null);
      })
      .when(!preview, el => el.w(26).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.accent)))
      .when(preview, el => el.px(7).gap(4).bg(t.hover).text_color(t.accent).hover(s => s.text_color(t.foreground))
        .child(div().text_size(12).font_medium().child(tr(this.on ? "Open" : "Edit"))))
      .child("↗");
  }

  rows(prefix, depth, out, t, openLabel) {
    if (out.length >= TOTAL || depth > 40) return out;
    const context = this.context;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[pathKey(`${this.root}/${path}`, this.context.windows)];
      out.push(h_flex().id(`file-${path}`).h(30).flex_none().pl(6 + Math.min(depth, 8) * 14).pr(6).gap(7).items_center().rounded(6).cursor_pointer().tooltip(path).accessibility_label(path).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (!this.current(context)) return;
          if (entry.dir) this.toggle(path, cx);
          else { this.focus.focus(); this.show(path, cx); }
        })
        .child(entry.dir ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`).size(15).flex_none().text_color(entry.dir ? t.accent : t.dim))
        .child(div().flex_1().min_w(0).truncate().text_ellipsis_middle().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark)))
        .when(!entry.dir, el => el.child(this.editorButton(path, t, openLabel))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t, openLabel);
    }
    return out;
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    if (this.file && this.previewRevision !== documentRevision(location(), this.file)) {
      this.show(this.file, cx, this.hit, true);
    }
    const context = this.context;
    if (!this.openingSearch && shared(searchRequestKey) === context.key) {
      this.openingSearch = true;
      cx.spawn(async task => {
        this.openingSearch = false;
        if (this.current(context) && shared(searchRequestKey) === context.key) {
          setShared(searchRequestKey, null);
          this.search.open(task);
        }
      });
    }
    const t = theme();
    syncSyntax(this, cx, t);
    const font = this.code ? settings() : null;
    const bare = props()?.bare === true;
    const error = this.error || this.folderErrors.values().next().value;
    const searchLabel = this.file ? tr("Find in file") + " (Ctrl+F)" : tr("Search in files");
    const openLabel = tr("Open in editor");
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .track_focus(this.focus)
      .when(Boolean(this.code), el => el.key_context(this.find ? "HerdrFilePreview HerdrFileFind" : "HerdrFilePreview").on_action(findAction, (_e, cx) => {
        this.openFind(cx);
        cx.stop_propagation();
      }))
      .when(Boolean(this.find), el => el
        .on_action(nextMatch, (_e, cx) => { this.find.move(1, cx); cx.stop_propagation(); })
        .on_action(previousMatch, (_e, cx) => { this.find.move(-1, cx); cx.stop_propagation(); }))
      .when(Boolean(this.file) || this.search.active, el => el.on_key_down((e, cx) => {
        if (e.key === "escape" && this.find) this.closeFind(cx);
        else if (e.key === "escape" && this.file && this.search.active) this.search.back(cx);
        else if (e.key === "escape" && this.file) { this.show(null); cx.notify(); }
        else if (e.key === "escape" && this.search.active) this.search.leave(cx);
        else return;
        cx.stop_propagation();
      }))
      .when(!bare, el => el.rounded(8).bg(t.background).border_1().border_color(t.border))
      .child(panelHeader(t, bare)
        .when(Boolean(this.file) || this.search.active, el => el.child(iconButton(t, "files-back",
          tr(this.file && this.search.active ? "Back to results" : "Back to files"), icon("chevron-left"),
          (_e, cx) => {
            if (this.file && this.search.active) this.search.back(cx);
            else if (this.file) { this.show(null); cx.notify(); }
            else this.search.leave(cx);
          })))
        .when(!this.file, el => el
          .child(div().font_semibold().child(tr(this.search.active ? "Search" : "Files")))
          .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim)
            .tooltip(this.root ?? "").child(this.root?.split(/[\\/]/).pop() ?? "")))
        .when(Boolean(this.file), el => el.child(div().id("files-path").flex_1().min_w(0).truncate().text_ellipsis_middle().font_medium()
          .tooltip(this.file).child(this.file.split("/").pop() + (this.hit ? ":" + this.hit.line : ""))))
        .when(this.file ? Boolean(this.code) : this.root && !this.search.active, el => el.child(
          iconButton(t, this.file ? "files-find" : "files-search", searchLabel, icon("search"),
            (_e, cx) => this.file ? this.openFind(cx) : this.search.open(cx))))
        .when(Boolean(this.code) && !this.excerptLine, el => el.child(this.editorButton(this.file, t, openLabel, true)))
        .when(Boolean(this.root) && !this.file, el => el.child(
          iconButton(t, "files-refresh", tr("Refresh"), "↻", (_e, cx) => {
            if (this.search.active) { this.search.search(cx, 0); return; }
            if (this.context) { this.context.listAll = true; this.context.catchUp = true; }
            this.refresh(cx);
          })))
        .when(!bare, el => el.child(closePanel(t))))
      .when(!this.file && this.search.active, el => el.child(this.search.render(t)))
      .when(Boolean(this.find), el => el.child(this.find.render(t)))
      .when(!this.file && !this.search.active, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.rows("", 0, [], t, openLabel))
        .when(Boolean(error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(error || tr(this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limitedFolders.size > 0, el => el.child(div().p(8).text_size(11).text_color(t.dim).child(tr("File list limited to 500 entries per folder and 5,000 total"))))))
      .when(Boolean(this.previewNote), el => el.child(div().px(10).py(4).text_size(12).text_color(t.blocked).child(tr(this.previewNote))))
      .when(Boolean(this.file), el => el.child(this.code
        ? sourceEditor(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(tr(this.fileError || "Loading file…"))));
  }
}
