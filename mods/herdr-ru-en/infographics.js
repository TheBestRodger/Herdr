// Small native charts shared by the sidebar, the status row and the Changes panel.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { tr } from "./language.js";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// Match the order of the priority list. A client that hasn't reported yet
// must never look idle (ready to accept a message).
export const STATUS_ORDER = ["blocked", "done", "working", "idle", "unknown"];
const names = { blocked: "Needs input", done: "Done", working: "Working", idle: "Idle", unknown: "No status" };
const shortNames = { blocked: "Waiting", done: "Ready", working: "Working", idle: "Inactive", unknown: "No status" };

export function statusOf(value) {
  if (value === "error") return "blocked";
  return STATUS_ORDER.includes(value) ? value : "unknown";
}

export function statusLabel(value, short = false) {
  return tr((short ? shortNames : names)[statusOf(value)]);
}

export function statusMark(t, value) {
  const status = statusOf(value);
  if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(13).flex_none().text_color(t.working).spin(1000);
  if (status === "done") return svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.done);
  if (status === "idle") return div().size(8).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle);
  if (status === "unknown") return div().w(14).text_center().text_color(t.dim).child("–");
  return h_flex().flex_none().size(15).items_center().justify_center().rounded(4)
    .bg(t.blocked + "26").text_color(t.blocked).text_size(11).font_bold().child("!");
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

// Both the fill and the optional time marker use the same linear 0–100 scale.
export function meter(t, { value, width = "100%", height = 5, color, marker = null }) {
  const fill = clamp(value, 0, 100);
  return div().relative().flex_none().w(width).h(height).rounded(height / 2).bg(t.border)
    .when(fill > 0, el => el.child(div().absolute().left(0).top(0).h(height).w(fill + "%")
      .rounded(height / 2).bg(color ?? t.accent)))
    .when(Number.isFinite(marker), el => el.child(div().absolute()
      .left(clamp(marker, 0, 100) + "%").ml(-1).top(-2).w(2).h(height + 4).rounded(1).bg(t.foreground)));
}

// One bar split by status, in proportion to how many agents are in each.
export function statusBar(t, groups, total) {
  return h_flex().w_full().h(5).flex_none().gap(2).rounded(3).overflow_hidden()
    .children(groups.map(({ state, count }) => {
      const label = [statusLabel(state), count + "/" + total, Math.round(100 * count / total) + "%"].join(" · ");
      return div().id("status-share-" + state).h_full().flex_basis(0).flex_grow(count).min_w(1)
        .tooltip(label).accessibility_label(label).bg(state === "unknown" ? t.input : t[state]);
    }));
}

// Git counts are per index/worktree group. Do not label partial statistics
// (untracked files, binary entries, truncated lists) as totals for that group.
export function diffTotals({ count, files }) {
  if (!count || files.length !== count) return null;
  let add = 0, del = 0;
  for (const file of files) {
    if (file.binary || !Number.isFinite(file.add) || !Number.isFinite(file.del)) return null;
    add += file.add;
    del += file.del;
  }
  return { add, del };
}

export function diffScale(files) {
  return files.reduce((max, file) => Math.max(max, (file.add || 0) + (file.del || 0)), 1);
}

// All visible files share a scale. Keep a minimum two pixels of each nonzero
// sign so that even a small deletion in a large addition remains visible.
export function diffWidths(add, del, max, width = 46) {
  const minimum = n => n > 0 ? 2 : 0;
  const total = add + del;
  if (!total) return { add: 0, del: 0 };
  const extent = clamp(Math.round(width * total / Math.max(max, total)), minimum(add) + minimum(del), width);
  const added = clamp(Math.round(extent * add / total), minimum(add), extent - minimum(del));
  return { add: added, del: extent - added };
}

export function diffstat(t, file, scale) {
  const widths = diffWidths(file.add || 0, file.del || 0, scale);
  return h_flex().flex_none().w(46).h(6).rounded(2).bg(t.border).overflow_hidden()
    .when(widths.add > 0, el => el.child(div().h_full().w(widths.add).bg(t.ansi2)))
    .when(widths.del > 0, el => el.child(div().h_full().w(widths.del).bg(t.ansi1)));
}
