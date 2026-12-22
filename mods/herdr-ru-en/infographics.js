// Small native charts shared by the sidebar, the status row and the Changes panel.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// Lower is more urgent: blocked first, as everywhere else in the layout.
export const STATUS_ORDER = ["blocked", "working", "done", "idle"];

// Counts per status; anything unknown or unreported counts as idle.
export function tally(statuses) {
  const counts = { blocked: 0, working: 0, done: 0, idle: 0 };
  for (const status of statuses) counts[Object.hasOwn(counts, status) ? status : "idle"]++;
  return counts;
}

// Remaining share of a quota: plenty, low or nearly gone.
export function levelColor(t, left) {
  if (!Number.isFinite(left)) return t.dim;
  return left <= 10 ? t.ansi1 : left <= 25 ? t.blocked : t.done;
}

// What share of a quota window is still ahead, or null without a known reset.
export function windowLeft(row, now = Date.now()) {
  if (!(row?.minutes > 0) || !(row?.reset > 0)) return null;
  const ahead = (row.reset * 1000 - now) / (row.minutes * 60000);
  return Number.isFinite(ahead) ? clamp(ahead * 100, 0, 100) : null;
}

// A fixed-width bar filled to `value` percent. `marker` (percent) draws a tick
// over it, e.g. how much of the quota window is still ahead.
export function meter(t, { value, width = 44, height = 4, color, marker = null, track = null }) {
  const fill = Math.round(width * clamp(Number(value) || 0, 0, 100) / 100);
  return div().relative().flex_none().w(width).h(height).rounded(height / 2).bg(track ?? t.border)
    .child(div().absolute().left(0).top(0).h(height).w(fill).rounded(height / 2).bg(color ?? t.accent).transition("width", 300))
    .when(Number.isFinite(marker), el => el.child(div().absolute()
      .left(clamp(Math.round(width * marker / 100) - 1, 0, width - 2)).top(-2).w(2).h(height + 4).rounded(1).bg(t.foreground)));
}

// One bar split by status, in proportion to how many agents are in each.
export function statusBar(t, counts, { height = 6 } = {}) {
  const parts = STATUS_ORDER.filter(status => counts[status] > 0);
  if (!parts.length) return div().w_full().h(height).flex_none().rounded(height / 2).bg(t.border);
  return h_flex().w_full().h(height).flex_none().gap(2).rounded(height / 2).overflow_hidden()
    .children(parts.map(status => div().h_full().flex_basis(0).flex_grow(counts[status]).min_w(4)
      .bg(status === "idle" ? t.input : t[status])));
}

// GitHub-style blocks: how big a change is, and how much of it was added.
export function diffBlocks(add, del) {
  const total = Math.max(0, add) + Math.max(0, del);
  if (!total) return { add: 0, del: 0, empty: 5 };
  const filled = clamp(Math.ceil(Math.log2(total + 1) / 2), 1, 5);
  const added = Math.round(filled * Math.max(0, add) / total);
  return { add: added, del: filled - added, empty: 5 - filled };
}

export function diffstat(t, add, del) {
  const blocks = diffBlocks(add, del);
  const cell = color => div().size(6).flex_none().rounded(1.5).bg(color);
  return h_flex().flex_none().gap(1.5).items_center()
    .children([
      ...Array.from({ length: blocks.add }, () => cell(t.ansi2)),
      ...Array.from({ length: blocks.del }, () => cell(t.ansi1)),
      ...Array.from({ length: blocks.empty }, () => cell(t.border)),
    ]);
}

// One dot per agent, most urgent first; working ones breathe, idle ones are rings.
export function pips(t, statuses, max = 5) {
  const sorted = [...statuses].sort((a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b));
  const shown = sorted.slice(0, max), more = sorted.length - shown.length;
  return h_flex().flex_none().gap(3).items_center()
    .children(shown.map(status => {
      const dot = div().size(6).flex_none().rounded(3);
      if (status === "working") return dot.bg(t.working).loop("opacity", { from: 0.35, to: 1, period: 1400 });
      if (status === "blocked" || status === "done") return dot.bg(t[status]);
      return dot.border(1).border_color(t.idle ?? t.dim);
    }))
    .when(more > 0, el => el.child(div().text_size(10).text_color(t.dim).child(`+${more}`)));
}
