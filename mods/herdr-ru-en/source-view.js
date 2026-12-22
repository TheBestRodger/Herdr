// Derived from Herdr App 0.1.18, defaults/mods/files/main.js (Apache-2.0).
// Share the preview's language aliases and theme with full editor tabs.
import { Editor, EditorState } from "gpui-base";
import { theme } from "herdr";

const LANG = {
  ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js",
  toml: "yaml", jsonc: "json", svelte: "html", vue: "html",
};

export function sourceOptions(path, t) {
  const ext = /\.([^.\/]+)$/.exec(path)?.[1].toLowerCase() ?? "txt";
  return {
    language: Object.hasOwn(LANG, ext) ? LANG[ext] : ext,
    syntax: {
      keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4,
      type: t.ansi3, number: t.ansi1, constant: t.ansi6, boolean: t.ansi5,
      operator: t.ansi6, punctuation: t.foreground, "string.escape": t.ansi4,
      heading: t.ansi4, strong: t.foreground, code: t.ansi2, quote: t.muted, link: t.ansi4,
    },
  };
}

// GPUI takes concrete syntax colors only at creation. Repaint previews and
// untouched editors on a theme change without rereading the file. Once the
// user edits, the native undo stack takes precedence until the next reload.
const sources = new WeakMap();

export function sourceState(path, { value, ...options }, onEdit) {
  const t = theme();
  const state = EditorState.new({ ...sourceOptions(path, t), ...options, value });
  const source = { path, options, onEdit, background: t.background, foreground: t.foreground };
  sources.set(state, source);
  state.on("focus", () => { source.focused = true; });
  state.on("blur", () => { source.focused = false; });
  if (onEdit) state.on("change", (_event, cx) => {
    source.edited = true;
    onEdit(state, cx);
  });
  return state;
}

// Keep the background and uncolored text paired with the syntax palette,
// including the frame before the deferred refresh and buffers with undo history.
export function sourceEditor(state) {
  const palette = sources.get(state);
  return Editor.new(state).bg(palette.background).text_color(palette.foreground);
}

export function syncSyntax(view, cx, t, field = "code") {
  const state = view[field];
  const source = sources.get(state);
  if (!source || source.background === t.background || source.edited || source.pending) return;
  source.pending = true;
  // Creating native text state is only allowed outside render.
  cx.timer.after(0, task => {
    source.pending = false;
    if (view.closed || state !== view[field] || source.edited || source.background === theme().background) return;
    const range = state.selected_range();
    const next = sourceState(source.path, { ...source.options, value: state.value(),
      soft_wrap: view.wrap ?? source.options.soft_wrap ?? false }, source.onEdit);
    if (range) next.set_selected_range(range);
    const focused = source.focused;
    view[field] = next;
    state.release();
    if (focused) next.focus();
    task.notify();
  });
}
