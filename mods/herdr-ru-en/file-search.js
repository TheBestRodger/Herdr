import { div, svg } from "gpui-kit";
import { Button, h_flex, Input, InputState, Scrollbar, v_flex, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { run, setShared } from "herdr";
import { counted, tr } from "./language.js";
import { projectLocation } from "./projects.js";
import { literalPattern, readSearchExcerpt, searchProject, snippet } from "./project-search.js";

export const searchRequestKey = "herdr-customs.ru-en.open-file-search";

export function openFileSearch() {
  setShared(searchRequestKey, JSON.stringify(projectLocation()));
  run("layout.select", { stack: "panel-body", child: "files" });
  run("layout.show", { id: "panel" });
}

function button(t, id, label, content, action, selected = false) {
  const title = tr(label);
  return Button.new(id).tab_index(0).h(25).min_w(24).px(4).flex_none().flex().items_center().justify_center()
    .rounded(4).bg(selected ? t.selected : t.surface).text_color(selected ? t.accent : t.muted)
    .hover(style => style.bg(t.hover)).cursor_pointer().tooltip(title).accessibility_label(title)
    .on_click((_e, cx) => action(cx)).child(content);
}

function field(t, state, label, placeholder = tr(label), clear = null) {
  return h_flex().flex_1().min_w(0).h(30).relative().items_center().rounded(5).border_1().border_color(t.input).bg(t.surface)
    .when(!state.value(), el => el.child(div().absolute().left(7).right(5).truncate().text_size(12).text_color(t.dim).child(placeholder)))
    .child(Input.new(state).flex_1().min_w(0).h_full().px(7).text_size(12).accessibility_label(tr(label)))
    .when(Boolean(clear && state.value()), el => el.child(button(t, "search-clear", "Clear search", "×", clear)));
}

function matchText(t, { before, matched, after }) {
  return h_flex().flex_1().min_w(0).items_center().overflow_hidden().text_size(12)
    .when(Boolean(before), el => el.child(div().flex_none().max_w(140).truncate().text_color(t.muted).child(before)))
    .child(div().flex_none().bg(t.selected).text_color(t.accent).child(matched || "▏"))
    .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(after));
}

export class FindInFile {
  constructor(files) {
    this.files = files;
    this.context = files.context;
    const text = files.code.value(), range = files.code.selected_range() ?? { start: 0, end: 0 };
    this.start = Math.min(range.start, range.end);
    const selection = text.slice(this.start, Math.max(range.start, range.end));
    this.query = InputState.new({ value: /[\r\n]/.test(selection) || selection.length > 200 ? "" : selection });
    this.text = files.excerptLine ? null : text;
    this.originHit = files.hit;
    this.matches = [];
    this.index = 0;
    this.task = null;
    this.excerptTask = null;
    this.query.on("change", (_e, cx) => this.search(cx));
  }

  focus(cx) {
    this.query.focus();
    this.query.set_selected_range({ start: 0, end: this.query.value().length });
    if (!this.request && this.query.value()) this.search(cx);
    else cx.notify();
  }

  close() {
    this.request = null;
    this.task?.cancel();
    this.task = null;
    this.excerptTask?.cancel();
    this.excerptTask = null;
    this.query.release();
  }

  search(cx) {
    if (this.files.find !== this) return;
    this.task?.cancel();
    this.task = null;
    this.excerptTask?.cancel();
    this.excerptTask = null;
    const request = this.request = {}, query = this.query.value();
    this.matches = [];
    this.index = 0;
    this.pending = this.limited = false;
    this.error = null;
    if (!query || this.text !== null) {
      if (query) {
        const pattern = new RegExp(literalPattern(query), "giu");
        for (const match of this.text.matchAll(pattern)) this.matches.push(match.index);
        this.index = Math.max(0, this.matches.findIndex(offset => offset >= this.start));
      }
      this.select(cx);
      return;
    }

    // The host could only open an excerpt. Search the exact file on its machine.
    const path = this.files.file;
    const current = () => this.request === request && this.files.current(this.context);
    this.pending = true;
    this.task = cx.spawn(async task => {
      try {
        await task.sleep(200);
        if (!current()) return;
        const result = await searchProject(this.context, { query }, path);
        if (!current()) return;
        this.matches = result.groups[0]?.hits ?? [];
        this.limited = result.limited;
        const origin = this.originHit;
        this.index = Math.max(0, this.matches.findIndex(hit =>
          hit.line > origin.line || (hit.line === origin.line && hit.column >= origin.column)));
      } catch (error) {
        if (!current()) return;
        this.error = error.message || String(error);
      } finally {
        if (current()) {
          this.task = null;
          this.pending = false;
          this.select(task);
        }
      }
    });
    cx.notify();
  }

  move(step, cx) {
    const count = this.matches.length;
    if (!count || this.files.find !== this) return;
    this.error = null;
    this.index = (this.index + step + count) % count;
    this.files.code.focus();
    this.select(cx);
  }

  select(cx) {
    this.excerptTask?.cancel();
    this.excerptTask = null;
    const code = this.files.code, match = this.matches[this.index];
    if (match === undefined) {
      const start = this.text === null ? (code.selected_range()?.start ?? 0) : this.start;
      code.set_selected_range({ start, end: start });
    } else if (this.text !== null) {
      const end = match + this.query.value().length;
      code.set_selected_range({ start: match, end });
      // The editor paints its selection only while focused. Keep the match visible while typing.
      this.excerpt = snippet(this.text, match, end);
      this.excerpt.before = this.excerpt.before.split(/[\r\n]/).at(-1);
      this.excerpt.after = this.excerpt.after.split(/[\r\n]/, 1)[0];
    } else if (!this.files.selectHit(match)) {
      const request = this.request, path = this.files.file;
      const current = () => this.request === request && this.matches[this.index] === match && this.files.current(this.context);
      this.excerptTask = cx.spawn(async task => {
        try {
          const text = await readSearchExcerpt(this.context, path, match.line);
          if (!current()) return;
          if (text === null) throw new Error("This file is no longer available");
          if (text.includes("\0")) throw new Error("Binary file · no text preview");
          if (!this.files.selectHit(match, text)) throw new Error("The file has changed. Run the search again.");
        } catch (error) {
          if (current()) this.error = error.message || String(error);
        } finally {
          if (current()) {
            this.excerptTask = null;
            task.notify();
          }
        }
      });
    }
    cx.notify();
  }

  render(t) {
    const count = this.matches.length;
    let status = this.error;
    if (this.pending) status = "Searching…";
    else if (!status && !count && this.query.value()) status = this.limited ? "Result limit reached. Narrow your search." : "No matches";
    return v_flex().flex_none().px(7).pb(5).gap(3)
      .child(h_flex().items_center().gap(2)
        .child(field(t, this.query, "Find in file"))
        .when(count > 0, el => el
          .child(div().px(3).flex_none().text_size(11).text_color(t.muted).child(`${this.index + 1} / ${count}${this.limited ? "+" : ""}`))
          .child(button(t, "find-previous", "Previous match (Shift+Enter)", "↑", cx => this.move(-1, cx)))
          .child(button(t, "find-next", "Next match (Enter)", "↓", cx => this.move(1, cx))))
        .child(button(t, "find-close", "Close search (Esc)", "×", cx => this.files.closeFind(cx))))
      .when(count > 0, el => el.child(h_flex().h(20).px(2).items_center()
        .child(matchText(t, this.text === null ? this.matches[this.index] : this.excerpt))))
      .when(Boolean(status), el => el.child(div().px(2).text_size(12).whitespace_normal()
        .text_color(this.error ? t.blocked : t.muted).child(tr(status))));
  }
}

export class FileSearch {
  constructor(files, cx) {
    this.files = files;
    this.focus = cx.focus_handle();
    this.scroll = VirtualListScrollHandle.new();
    this.query = InputState.new();
    this.include = InputState.new();
    this.exclude = InputState.new();
    for (const input of [this.query, this.include, this.exclude]) {
      input.on("change", (_e, cx) => { if (this.active) this.search(cx); });
      input.on("submit", (_e, cx) => {
        const row = this.rows[this.selected] ?? this.rows.find(row => row.hit);
        if (input === this.query && row) this.pick(row, cx);
        else this.search(cx, 0);
      });
    }
    this.clearResults();
  }

  clearResults() {
    this.request = null;
    this.task?.cancel();
    this.task = null;
    this.result = null;
    this.error = null;
    this.collapsed = new Set();
    this.rows = [];
    this.selected = -1;
  }

  reset() {
    this.active = false;
    this.clearResults();
    for (const input of [this.query, this.include, this.exclude]) {
      if (input.value()) input.set_value("");
    }
    this.matchCase = this.wholeWord = this.regex = this.filters = false;
  }

  close() {
    this.active = false;
    this.clearResults();
    for (const input of [this.query, this.include, this.exclude]) input.release();
    this.focus.release();
    this.scroll.release();
  }

  open(cx) {
    this.files.show(null);
    this.active = true;
    this.query.focus();
    this.query.set_selected_range({ start: 0, end: this.query.value().length });
    if (this.query.value() && !this.result) this.search(cx, 0);
    else cx.notify();
  }

  leave(cx) {
    this.active = false;
    this.clearResults();
    this.files.show(null);
    cx.notify();
  }

  search(cx, delay = 250) {
    this.clearResults();
    const query = this.query.value(), context = this.files.context;
    if (this.active && query && context.cwd) {
      const request = {};
      this.request = request;
      const options = { query, matchCase: this.matchCase, wholeWord: this.wholeWord, regex: this.regex,
        include: this.include.value(), exclude: this.exclude.value() };
      const current = () => this.request === request && this.files.current(context);
      this.task = cx.spawn(async task => {
        if (delay) await task.sleep(delay);
        if (!current()) return;
        try {
          const result = await searchProject(context, options);
          if (!current()) return;
          this.result = result;
          this.buildRows();
        } catch (error) {
          if (current()) this.error = error.message || String(error);
        } finally {
          if (current()) {
            this.request = null;
            this.task = null;
            task.notify();
          }
        }
      });
    }
    cx.notify();
  }

  buildRows() {
    const rows = [];
    for (const { path, hits } of this.result.groups) {
      rows.push({ id: "file-" + path, path, count: hits.length });
      if (!this.collapsed.has(path)) for (const hit of hits) {
        rows.push({ id: JSON.stringify([path, hit.line, hit.column]), path, hit });
      }
    }
    this.rows = rows;
  }

  pick(row, cx) {
    if (!this.files.current(this.files.context)) return;
    if (row.hit) {
      this.selected = this.rows.indexOf(row);
      this.files.show(row.path, cx, row.hit);
    } else {
      if (!this.collapsed.delete(row.path)) this.collapsed.add(row.path);
      this.selected = -1;
      this.buildRows();
    }
    cx.notify();
  }

  move(direction, cx) {
    const first = this.selected < 0 && direction < 0 ? this.rows.length - 1 : this.selected + direction;
    for (let i = first; i >= 0 && i < this.rows.length; i += direction) {
      if (!this.rows[i].hit) continue;
      this.selected = i;
      this.scroll.scroll_to_item(i, "center");
      cx.notify();
      break;
    }
  }

  back(cx) {
    this.files.show(null);
    this.query.focus();
    if (this.selected >= 0) this.scroll.scroll_to_item(this.selected, "center");
    cx.notify();
  }

  renderRow(row, t) {
    if (!row.hit) return h_flex().size_full().px(6).gap(6).items_center().cursor_pointer().bg(t.surface)
      .child(svg("mods/files/chevron-" + (this.collapsed.has(row.path) ? "right" : "down") + ".svg").size(12).flex_none())
      .child(div().flex_1().min_w(0).truncate().font_medium().child(row.path))
      .child(div().flex_none().text_color(t.dim).child(String(row.count)));
    return h_flex().size_full().pl(13).pr(6).items_center().cursor_pointer().overflow_hidden().text_size(12)
      .when(this.rows[this.selected] === row, el => el.bg(t.hover))
      .child(div().mr(7).flex_none().text_color(t.dim).child(String(row.hit.line)))
      .child(matchText(t, row.hit));
  }

  status() {
    if (!this.files.root) return tr("No folder");
    if (this.error === "File search failed") return tr(this.error);
    if (this.error) return tr("File search failed") + " · " + tr(this.error);
    if (this.request) return tr("Searching…");
    if (!this.result) return "";
    if (!this.result.count) return this.result.limited ? "" : tr("No matches");
    return counted(this.result.count, "match", "matches", "совпадение", "совпадения", "совпадений") + " · " +
      counted(this.result.groups.length, "file", "files", "файл", "файла", "файлов");
  }

  render(t) {
    const toggle = (name, label, glyph) => button(t, "search-" + name, label, glyph, cx => {
      this[name] = !this[name];
      this.search(cx, 0);
    }, this[name]);
    const result = this.result, rows = this.rows, status = this.status();
    return v_flex().flex_1().min_h(0).track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === "escape") this.leave(cx);
        else if (e.key === "up" || e.key === "down") this.move(e.key === "up" ? -1 : 1, cx);
        else return;
        cx.stop_propagation();
      })
      .child(v_flex().flex_none().p(7).gap(4)
        .child(h_flex().items_center().gap(2)
          .child(field(t, this.query, "Search in files", tr("Search in files"), cx => {
            this.query.set_value("");
            this.query.focus();
            this.search(cx, 0);
          }))
          .child(toggle("matchCase", "Match case", "Aa"))
          .child(toggle("wholeWord", "Match whole word", "ab"))
          .child(toggle("regex", "Use regular expression", ".*"))
          .child(button(t, "search-filters", "Files to include or exclude", "…", cx => { this.filters = !this.filters; cx.notify(); },
            this.filters || Boolean(this.include.value() || this.exclude.value()))))
        .when(this.filters, el => el
          .child(h_flex().child(field(t, this.include, "Files to include", tr("Files to include") + "  (*.js, src/**)")))
          .child(h_flex().child(field(t, this.exclude, "Files to exclude", tr("Files to exclude") + "  (*.log, dist/)"))))
        .when(Boolean(status), el => el.child(div().px(2).py(3).text_size(12).whitespace_normal().text_color(this.error ? t.blocked : t.muted).child(status)))
        .when(result?.limited, el => el.child(div().px(2).text_size(11).whitespace_normal().text_color(t.muted)
          .child(tr("Result limit reached. Narrow your search.")))))
      .when(rows.length > 0, el => el.child(v_flex().relative().flex_1().min_h(0)
        .child(v_virtual_list("file-search-results", rows.length, 26, index => rows[index].id,
          range => rows.slice(range.start, range.end).map(row => this.renderRow(row, t)))
          .size_full().track_scroll(this.scroll).on_item_click((id, cx) => {
            if (this.rows !== rows) return;
            const row = rows.find(row => row.id === id);
            if (row) this.pick(row, cx);
          }))
        .child(Scrollbar.vertical("file-search-results").absolute().inset_0())));
  }
}
