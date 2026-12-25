// Derived from Herdr App 0.1.18, defaults/mods/agents/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { tr, language } from "./language.js";
// Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { div, svg } from "gpui-kit";
import { Button, ScrollHandle, v_flex, h_flex } from "gpui-base";
import { agents, appHome, checking, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, settings, layout } from "herdr";
import { deepSeekColor, deepSeekIconPath, isDeepSeek, openLaunchMenu, projectName, unreportedAgentTabs } from "./projects.js";
import { attachImplicitSubagents, fetchSubagents, hasImplicitCandidates, terminalClient } from "./subagents.js";
import { openSubagentView } from "./subagent-view.js";
import { agentTitle, findBlock, iconButton, isRail, leadPanes, programIcon as icon, sectionTitle, sidebarWidth, toggleSidebar } from "./workspace-ui.js";
import { STATUS_ORDER, agentDot, statusBar, statusLabel, statusMark, statusOf } from "./infographics.js";

// A named launcher can be waiting at a login prompt. Keep it separate from
// clients that explicitly reported "idle", including when cycling through them.
export function activityGroups(reports, unreported) {
  const members = new Map(STATUS_ORDER.map(state => [state, []]));
  for (const agent of reports) members.get(statusOf(agent.status)).push({ pane: agent.pane, focused: agent.focused });
  for (const tab of unreported) members.get("unknown").push({ tab: tab.id, focused: tab.active });
  return STATUS_ORDER.filter(state => members.get(state).length).map(state => {
    const group = members.get(state);
    const next = group[(group.findIndex(item => item.focused) + 1) % group.length];
    return { state, count: group.length, next };
  });
}

function focusAgent(target) {
  if (findBlock(layout(), "stage")?.hidden) run("layout.hide", { id: "panel" });
  if (target.tab) run("tab.select", { id: target.tab });
  else run("pane.focus", target);
}

function activity(t, groups, width) {
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const compact = width < groups.length * 58 + 24;
  const cell = ({ state, count, next }) => {
    const label = statusLabel(state) + " · " + count + "/" + total + " · " + tr("Go to next agent");
    const color = state === "unknown" || state === "idle" ? t.muted : t[state];
    return Button.new("activity-" + state).tab_index(0).cursor_pointer().flex().flex_1().min_w(0)
      .tooltip(label).accessibility_label(label).hover(s => s.bg(t.hover))
      .on_click(() => focusAgent(next.tab ? { tab: next.tab } : { pane: next.pane }))
      .flex_col().items_center().py(4).rounded(6).gap(1)
      .child(h_flex().gap(5).items_center().child(agentDot(t, state))
        .child(div().text_size(16).font_family("Cascadia Mono").font_semibold().text_color(color).child(String(count))))
      .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(statusLabel(state, true)));
  };
  const perRow = compact ? Math.ceil(groups.length / 2) : groups.length;
  return v_flex().flex_none().px(12).pb(7).gap(4)
    .child(statusBar(t, groups, total))
    .child(h_flex().gap(2).children(groups.slice(0, perRow).map(cell)))
    .when(compact, el => el.child(h_flex().gap(2).children(groups.slice(perRow).map(cell))));
}

const SECTION_STATUS = [...STATUS_ORDER].reverse();
const RANK = Object.fromEntries(SECTION_STATUS.map((state, index) => [state, index]));
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
// A kept sub-agent (one with a pane) is in agents() too: it keeps its own status, done included.
const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Tab order", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];

function duration(ms) {
  const m = Math.floor(ms / 60000);
  const ru = language() === "ru";
  if (m < 1) return ru ? "<1 мин" : "<1m";
  if (m < 60) return ru ? `${m} мин` : `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}${ru ? " ч" : "h"}` : `${Math.floor(h / 24)}${ru ? " д" : "d"}`;
}

export default class Agents {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.closed = false;
    this.folded = new Set();
    this.scroll = ScrollHandle.new();
    this.implicitSnapshot = null;
    this.implicitKey = "";
    this.implicitLoading = false;
    this.implicitCandidateKey = "";
    // Each agent's last state and when it changed (ms), kept across restarts.
    try { this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}"); } catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    try { this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]"); } catch { this.pendingPins = []; }
    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    this.clockTimer = cx.timer.every(30000, (cx) => cx.notify());
    if (!checking()) {
      this.subagentTimer = cx.timer.every(2500, (taskCx) => this.pollSubagents(taskCx));
      this.pollSubagents(cx);
    }
  }

  close() {
    this.closed = true;
    this.subagentTimer?.cancel?.();
    this.subagentTimer = null;
    this.clockTimer?.cancel?.();
    this.clockTimer = null;
    this.scroll?.release();
  }

  pollSubagents(cx) {
    if (this.closed || this.implicitLoading || checking() || !appHome() || window()?.visible === false) return;
    const space = spaces().find(s => s.active);
    const reports = agents().filter(a => a.space === space?.id);
    const all = terminals();
    if (!hasImplicitCandidates(reports, all)) {
      if (this.implicitSnapshot) {
        this.implicitSnapshot = null;
        this.implicitKey = "";
        cx?.notify?.();
      }
      return;
    }
    this.implicitLoading = true;
    cx.spawn(async (taskCx) => {
      try {
        const next = await fetchSubagents();
        if (this.closed || !next) return;
        const key = JSON.stringify(next);
        if (key !== this.implicitKey) {
          this.implicitKey = key;
          this.implicitSnapshot = next;
          taskCx.notify();
        }
      } finally {
        this.implicitLoading = false;
      }
    });
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[statusOf(a.status)];
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child(tr("Sort agents")))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(tr(s.label)))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(childrenByParent, addr, lead = [], seen = new Set([addr])) {
    const kids = childrenByParent.get(addr) ?? [];
    return kids.flatMap((k, i) => {
      if (seen.has(k.address)) return [];
      const nextSeen = new Set(seen);
      nextSeen.add(k.address);
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(childrenByParent, k.address, [...lead, last ? "" : "│"], nextSeen),
      ];
    });
  }

  subRow(t, s, shown) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = isDeepSeek({ agent: k })
      ? svg(deepSeekIconPath).size(14).flex_none().text_color(deepSeekColor)
      : icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    const title = k.name || k.template || k.program?.name || k.address;
    const hint = k.implicit
      ? [title, statusLabel(st), tr("Inspect subagent log")].filter(Boolean).join(" · ")
      : [title, statusLabel(st)].filter(Boolean).join(" · ");
    return h_flex()
      .id(`sub-${k.address}`)
      .tooltip(hint)
      .accessibility_label(hint)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .cursor_pointer()
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        if (k.implicit) openSubagentView(k, st);
        else if (this.listed.has(k.address)) focusAgent({ terminal: k.address });
        else this.peek(k.address);
      })
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(title))
      .child(statusMark(t, st));
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    const width = sidebarWidth(), collapsed = isRail(width);
    const sort = sortOf();
    const allAgents = agents();
    this.listed = new Map(allAgents.map((a) => [a.address, a.status]));
    const all = terminals();
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(allAgents, now);
    const space = spaces().find(s => s.active);
    const reports = allAgents.filter(a => a.space === space?.id);
    const unreported = unreportedAgentTabs(space, reports);
    const count = reports.length + unreported.length;
    const groupsByState = activityGroups(reports, unreported);
    const dashboard = width >= 216 && count >= 3 && groupsByState.length > 1 && !this.short;
    const detailed = width >= 214 && count <= 6 && !this.short;
    const selected = reports.find(a => a.focused)?.address ?? shown;
    const revealSelection = selected && selected !== this.selected;
    this.selected = selected;
    const pinnedRoots = new Set(reports.filter(a => a.pinned).map(a => a.address));
    const termByAddr = new Map(all.map(t => [t.address, t]));
    const candidateKey = reports.filter(a => terminalClient(a, termByAddr.get(a.address)) !== null)
      .map(a => `${a.address}:${a.status}`).join(",");
    if (candidateKey && candidateKey !== this.implicitCandidateKey && !this.implicitLoading && !checking() && appHome()) {
      this.implicitCandidateKey = candidateKey;
      cx?.timer?.after?.(0, (taskCx) => this.pollSubagents(taskCx));
    } else if (!candidateKey) {
      this.implicitCandidateKey = "";
    }
    const implicitSubs = attachImplicitSubagents(reports, all, this.implicitSnapshot);
    const childrenByParent = new Map();
    for (const term of [...all, ...implicitSubs]) {
      // Pinned helpers are already top-level rows, including their subtree.
      if (term.state !== "live" || !term.parent || pinnedRoots.has(term.address)) continue;
      let bucket = childrenByParent.get(term.parent);
      if (!bucket) { bucket = []; childrenByParent.set(term.parent, bucket); }
      bucket.push(term);
    }
    const trees = new Map();
    const subsOf = (addr) => {
      let cached = trees.get(addr);
      if (!cached) {
        cached = this.tree(childrenByParent, addr);
        trees.set(addr, cached);
      }
      return cached;
    };
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = new Set(collapsed ? [] : reports.flatMap((a) => subsOf(a.address).map((s) => s.t.address)));
    let list = reports.filter((a) => a.pinned || !nested.has(a.address));
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const byPriority = sort.id === "priority";
    // A helper's done is its own row's news: it doesn't pull a working parent out of Working.
    const kidRank = (k) => { const s = kidStatus(k, this.listed); return RANK[s === "done" ? "idle" : s] ?? 0; };
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...subsOf(a.address).map((s) => kidRank(s.t)))]));
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    let activeRow = null;
    const withKids = (a, i) => {
      const subs = collapsed ? [] : subsOf(a.address);
      const r = row(a, i, subs);
      if (a.focused) activeRow = r;
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map(s => {
        const child = this.subRow(t, s, selected);
        if (s.t.address === selected) activeRow = child;
        return child;
      })];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .tooltip(tr(open ? "Hide helpers" : "Show helpers"))
        .h(24)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(panes());
    const tabs = new Map((space?.tabs ?? []).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? agentTitle(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const row = (a, i, subs = []) => {
      const pic = isDeepSeek({ tab: tabs.get(a.tab), agent: a })
        ? svg(deepSeekIconPath).size(16).flex_none().text_color(deepSeekColor)
        : icon(a.program, 16, t.foreground);
      const detail = label(a);
      const name = detail && !/^\d+$/.test(detail) ? detail : a.program?.name || a.title || a.address;
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      const state = statusOf(a.status);
      const when = this.since(a);
      const elapsed = when ? duration(now - when) : "";
      const subtitle = [a.program?.name !== name && a.program?.name, machine, elapsed].filter(Boolean).join(" · ");
      const hint = [name, statusLabel(state), subtitle].filter(Boolean).join(" · ");
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .tooltip(hint).accessibility_label(hint).cursor_pointer().h(30)
          .mx(5)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(a.focused, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => focusAgent({ pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(statusMark(t, state)));
      }
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(5)
        .rounded(5)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? tr("Unpin") : tr("Pin to the top"))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .h(detailed ? 48 : 33)
        .tooltip(hint).accessibility_label(hint)
        .flex_none()
        .rounded(7)
        .items_center()
        .gap(9)
        .when(!a.focused && state === "blocked", el => el.bg(t.blocked + "0e"))
        .when(a.focused, el => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => focusAgent({ pane: a.pane }))
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          })).child(pic)))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().truncate().text_color(idle ? t.muted : t.foreground).when(a.focused, el => el.font_medium()).child(name))
          .when(detailed && Boolean(subtitle), el => el.child(div().truncate().text_size(11).text_color(t.dim).child(subtitle))))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(this.hovered === a.address, el => el.child(pin))
        .when(!detailed && width >= 210 && this.hovered !== a.address && Boolean(elapsed), el =>
          el.child(div().flex_none().text_size(11).text_color(t.dim).child(elapsed)))
        .child(h_flex().flex_none().gap(5).items_center().child(statusMark(t, state))
          .when(detailed && width >= 244 && !subs.length && this.hovered !== a.address, el =>
            el.child(div().text_size(11).text_color(state === "idle" ? t.dim : t[state]).child(statusLabel(state)))));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: tr("Pinned"), status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a);
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? statusLabel(SECTION_STATUS[r]) : projectName(space), status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(statusMark(t, top)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };
    if (revealSelection) {
      for (const group of groups) {
        for (const agent of group.members) {
          if (agent.address === selected) this.folded.delete(group.id);
          else if (subsOf(agent.address).some(sub => sub.t.address === selected)) {
            this.folded.delete(agent.address);
            this.folded.delete(group.id);
          }
        }
      }
    }
    const rows = collapsed || (!pinned.length && (count <= 6 || !byPriority))
      ? list.flatMap(withKids)
      : groups.flatMap(g => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);
    for (const tab of unreported) {
      const lead = leads.get(tab.id);
      const pic = isDeepSeek({ tab, pane: lead })
        ? svg(deepSeekIconPath).size(14).flex_none().text_color(deepSeekColor)
        : icon(lead?.program, 14, t.dim) ?? svg("mods/workspace-chrome/terminal.svg").size(14).text_color(t.dim);
      rows.push(h_flex().id("agent-tab-" + tab.id).h(collapsed ? 30 : 35).px(8).gap(8).rounded(7).flex_none()
        .items_center().cursor_pointer().hover(style => style.bg(t.hover))
        .when(tab.active, el => el.bg(t.selected)).tooltip(tab.name + " · " + tr("Waiting for the first status report"))
        .on_click(() => focusAgent({ tab: tab.id }))
        .when(!collapsed, el => el.child(pic))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(collapsed ? String(tab.index) : tab.name))
        .when(!collapsed && width >= 218, el => el.child(div().flex_none().text_color(t.dim).text_size(11).child(tr("No status")))));
      if (tab.active) activeRow = rows.at(-1);
    }
    // A counter or keyboard shortcut can focus an agent far below the fold.
    const activeAt = activeRow ? rows.indexOf(activeRow) : -1;
    if (activeAt >= 0 && (activeAt !== this.activeAt || revealSelection)) this.scroll.scroll_to_item(activeAt);
    this.activeAt = activeAt;

    const sortLabel = tr("Sort agents") + " · " + tr(sort.label);
    const openSort = () => openOverlay({ mod: "herdr-ru-en", kind: "popup", width: 218, height: 140,
      props: { part: "agents", sortMenu: true } });
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .on_size_change((size, cx) => {
        const short = size.height / settings().zoom < 230;
        if (this.short !== short) { this.short = short; cx.notify(); }
      })
      .when(!collapsed && Boolean(space), el => el.child(
        h_flex().h(42).flex_none().pl(15).pr(10).gap(4).items_center()
          .child(sectionTitle(t, tr("Agents"), count))
          .when(count > 1, bar => bar.child(width < 232
            ? iconButton(t, "ag-sort", sortLabel, svg(`mods/workspace-chrome/${sort.icon}.svg`).size(15), openSort)
            : Button.new("ag-sort").tab_index(0).h(28).px(6).gap(5).flex().items_center().rounded(6).cursor_pointer()
                .accessibility_label(sortLabel).tooltip(sortLabel).text_size(11.5).text_color(t.muted)
                .hover(style => style.bg(t.hover).text_color(t.foreground)).on_click(openSort)
                .child(tr(sort.label)).child(svg("mods/workspace-chrome/chevron-down.svg").size(12))))))
      .when(dashboard, el => el.child(activity(t, groupsByState, width)))
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).gap(2).overflow_y_scrollbar().track_scroll(this.scroll)
        .when(!count && !collapsed && Boolean(space), el => el.child(
          v_flex().px(7).gap(9).flex_none()
            .child(div().text_size(12).text_color(t.dim).child(tr("No agents yet")))
            .child(Button.new("start-agent").tab_index(0).flex().h(32).gap(6).items_center().justify_center()
              .text_color(t.accent).text_size(12).bg(t.surface).rounded(6).hover(s => s.bg(t.hover)).cursor_pointer()
              .on_click(openLaunchMenu).child(svg("mods/workspace-chrome/plus.svg").size(14))
              .child(div().min_w(0).truncate().child(tr("Start an agent"))))))
        .children(rows))
      .when(collapsed && window()?.platform === "macos" && !window()?.fullscreen, el => el.child(
        h_flex().h(30).flex_none().items_center().justify_center().child(iconButton(t, "collapse", tr("Expand sidebar"),
          svg("mods/workspace-chrome/chevron-right.svg").size(15), toggleSidebar))));
  }
}
