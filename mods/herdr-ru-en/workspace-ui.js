import { div, image, svg } from "gpui-kit";
import { Button, h_flex, Input } from "gpui-base";
import { layout, run, shared, setShared, window } from "herdr";
import { tr } from "./language.js";

export function findBlock(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findBlock(child, id);
    if (found) return found;
  }
  return null;
}

export function isPanelVisible(panelId, root = layout()) {
  if (!root) return true;
  const panel = findBlock(root, "panel");
  if (!panel) return true;
  if (panel.hidden) return false;
  const body = findBlock(panel, "panel-body");
  return !body || body.active === panelId;
}

export function programIcon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// Derived from Herdr App 0.1.18, defaults/mods/agents/main.js (Apache-2.0).
// Drops status glyphs/spinners before an agent title while keeping brackets and regular emoji.
const cleanAgentTitle = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

export function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal && !p.program) continue;
    const current = leads.get(p.tab);
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

export function agentTitle(tab, l) {
  const prog = l?.program?.name;
  const live = cleanAgentTitle(l?.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.named ? tab.name : prog || tab.name;
}

export const sidebarWidth = (root = layout()) => findBlock(root, "sidebar")?.size?.px ?? 268;
export const isRail = width => width < 160;

export function toggleSidebar() {
  const width = sidebarWidth();
  const saved = shared("sidebar.width");
  const expanded = Number.isFinite(saved) && !isRail(saved) ? saved : 268;
  if (!isRail(width)) setShared("sidebar.width", width);
  const rail = window()?.platform === "macos" ? 76 : 48;
  run("layout.resize", { id: "sidebar", px: isRail(width) ? expanded : rail });
}

export const stopPress = (_e, cx) => cx.stop_propagation();
export const icon = (name, size = 15) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

export function iconButton(t, id, label, content, action) {
  return Button.new(id).tab_index(0).flex().size(28).flex_none().items_center().justify_center()
    .rounded(6).text_color(t.muted).cursor_pointer().tooltip(label).accessibility_label(label)
    .hover(style => style.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", stopPress).on_click(action).child(content);
}

export function sectionTitle(t, title, count) {
  return h_flex().flex_1().min_w(0).gap(7).items_center()
    .child(div().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(title))
    .when(count > 0, el => el.child(div().flex_none().text_size(11.5).font_medium().text_color(t.dim).child(String(count))));
}

export function closePanel(t) {
  return iconButton(t, "panel-close", tr("Hide side panel"), icon("x"), () => run("layout.hide", { id: "panel" }));
}

export function panelHeader(t, bare = false) {
  return h_flex().h(bare ? 32 : 36).flex_none().pl(bare ? 9 : 13).pr(7).gap(4).items_center()
    .when(!bare, el => el.border_b(1).border_color(t.border));
}

export function fileHeading(t, { cwd, path, on }) {
  const parts = path.split("/"), name = parts.pop();
  const full = [on, cwd + (/[\\/]$/.test(cwd) ? "" : "/") + path].filter(Boolean).join(" · ");
  return h_flex().id("editor-path").flex_1().min_w(0).gap(6).items_center().overflow_hidden()
    .tooltip(full).accessibility_label(full)
    .child(icon("file-text", 15).text_color(t.accent))
    .when(parts.length > 0, el => el.child(div().min_w(0).truncate().text_ellipsis_middle().text_color(t.dim).child(parts.join("/") + "/")))
    .child(div().min_w(0).truncate().text_ellipsis_middle().font_semibold().text_color(t.foreground).child(name));
}

// A single choice within a group of agents, models or review settings.
export function choice(t, id, label, active, onClick, { danger = false, hint = label, quiet = false } = {}) {
  const bg = danger ? t.ansi1 + "22" : t.selected;
  return Button.new(id).tab_index(0).h(27).px(8).flex_none().flex().items_center().justify_center()
    .rounded(6).text_size(12).cursor_pointer().accessibility_label(hint)
    .text_color(active ? (danger ? t.ansi1 : t.foreground) : t.muted)
    .when(!quiet, el => el.bg(t.surface).border_1().border_color(active ? (danger ? t.ansi1 : t.accent) : t.border))
    .when(active, el => el.bg(bg).font_semibold())
    .when(!active, el => el.hover(s => s.bg(t.hover).text_color(danger ? t.ansi1 : t.foreground)))
    .on_mouse_down("left", stopPress).on_click(onClick).child(label);
}

// Render the placeholder with the current language without replacing a
// native input (which would disturb its text, caret and keyboard focus).
export function searchField(t, state, label, clearId, clear) {
  const hasText = Boolean(state.value());
  return h_flex().flex_none().h(32).px(8).gap(7).items_center().rounded(6).bg(t.chrome).border_1().border_color(t.input)
    .child(icon("search", 14).text_color(t.dim))
    .child(div().flex_1().min_w(0).relative().h_full()
      .when(!hasText, box => box.child(div().absolute().left(0).right(0).top(6).truncate().text_size(12.5).text_color(t.dim).child(label)))
      .child(Input.new(state).h_full().w_full().text_size(12.5).accessibility_label(label)))
    .when(hasText, box => box.child(iconButton(t, clearId, tr("Clear search"), icon("x", 13),
      (_event, cx) => {
        state.set_value("");
        state.focus();
        clear?.();
        cx.notify();
      }).size(23)));
}
