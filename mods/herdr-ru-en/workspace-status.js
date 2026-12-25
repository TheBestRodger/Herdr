// Derived from Herdr App 0.1.18, defaults/mods/workspace-status/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { language, tr } from "./language.js";
import { agentDot, levelColor, meter, projectActivity, windowLeft } from "./infographics.js";
import { agentPresets, sshProject } from "./projects.js";
import { globalShortcut } from "./shortcuts.js";
import { icon, iconButton } from "./workspace-ui.js";
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { agents, appHome, checking, exec, openOverlay, run, settings, spaces, theme, window } from "herdr";

const interval = 5 * 60 * 1000;
const backoffInterval = 30 * 60 * 1000;
const readerTimeout = 35 * 1000;
const stalePendingTimeout = readerTimeout + 10 * 1000;
const waitStep = 50;
const statuses = {
  loading: "Loading…", signin: "sign in", key: "no key", badKey: "check key",
  api: "API billing", missing: "not installed", unknown: "unavailable",
  node: "check Node.js", timeout: "request timed out",
};

// Windows shortcuts don't run the shell profile that puts fnm's Node on PATH.
// Retry only a missing executable, never a running or failed quota request.
async function readQuotas(ids) {
  const args = [appHome() + "/mods/herdr-ru-en/node-helper.cjs", "quota", "all", ...ids];
  const options = { timeout: readerTimeout };
  let response;
  try {
    response = await exec("node", args, options);
  } catch (error) {
    if (error?.code !== "ENOENT" && !/ENOENT|cannot start node\b|program not found|os error 2\b/i.test(String(error))) throw error;
    if (window()?.platform === "windows") {
      response = await exec("fnm", ["exec", "--using=default", "node", ...args], options).catch(() => null);
    }
    if (response?.code !== 0) return Object.fromEntries(ids.map(id => [id, { state: "node" }]));
  }
  if (response.code !== 0) throw new Error("quota reader");
  return JSON.parse(response.stdout);
}

function ttlFor(value) {
  return value?.state === "missing" || value?.state === "api" ? backoffInterval : interval;
}

function updatedAgo(at) {
  if (!at) return "";
  const mins = Math.floor((Date.now() - at) / 60000);
  if (mins < 1) return tr("updated just now");
  const elapsed = mins < 60 ? mins + tr("m") : Math.floor(mins / 60) + tr("h");
  return language() === "ru" ? `обновлено ${elapsed} назад` : `updated ${elapsed} ago`;
}

function period(row) {
  const m = row.minutes;
  if (!(m > 0)) return row.label || "";
  if (m % 1440 === 0) return (m / 1440) + tr("d");
  if (m % 60 === 0) return (m / 60) + tr("h");
  return m + tr("m");
}

function pct(row) {
  const value = row.left;
  if (value > 0 && value < 1) return "<1%";
  if (value > 99 && value < 100) return ">99%";
  return Math.round(value) + "%";
}

function groupLabel(group) {
  return ({ "Gemini Models": "Gemini", "Claude and GPT models": "Claude/GPT" })[group] ?? group;
}

function describe(value) {
  if (value?.state !== "ok") return tr(statuses[value?.state ?? "loading"] ?? statuses.unknown);
  if (Array.isArray(value.balances)) return value.balances.map(b => b.amount + " " + b.currency).join(" / ") || tr("unavailable");
  return quotaRows(value).map(row => [row.prefix, period(row), pct(row), resetText(row)]
    .filter(Boolean).join(" · ")).join("\n") || tr("unavailable");
}

// Absolute currency balances and percentages have different units. Only
// compare percentage windows. Fall back to the full details on small screens.
export function quotaSummary(data, width) {
  const choices = [];
  for (const agent of agentPresets) {
    const value = data[agent.id]?.value;
    const rows = quotaRows(value);
    const row = rows.length ? rows.reduce((low, r) => r.left < low.left ? r : low) : null;
    const balance = value?.state === "ok" && Array.isArray(value.balances) && value.balances.length;
    if (row || balance) choices.push({ agent, row, summary: row ? pct(row) : describe(value), value });
  }
  if (width < 248 || !choices.length) return [];
  const room = Math.floor((width - 100) / 150);
  if (room >= choices.length) return choices;
  const lowest = choices.filter(c => c.row).sort((a, b) => a.row.left - b.row.left);
  return (lowest.length ? lowest : choices).slice(0, Math.max(1, room));
}

const records = new Map();
const activeRuns = new Map();
let generation = 0;
let forceRequestedGen = 0;

export function resetQuotaCache() {
  records.clear();
  activeRuns.clear();
  generation = 0;
  forceRequestedGen = 0;
}

function isRunAlive(run, now = Date.now()) {
  if (!run || run.done || run.abandoned) return false;
  if (run.owner?.closed) return false;
  if (run.task?.is_done?.()) return false;
  if (now - run.startedAt >= stalePendingTimeout) return false;
  return true;
}

function clearRun(run) {
  for (const id of run.ids) {
    if (activeRuns.get(id) === run) activeRuns.delete(id);
  }
}

function pruneStaleRuns(now = Date.now()) {
  for (const [id, run] of activeRuns) {
    if (!isRunAlive(run, now)) {
      run.abandoned = true;
      activeRuns.delete(id);
    }
  }
}

function isDue(entry, now, targetGen = forceRequestedGen) {
  if (!entry?.at) return true;
  if (targetGen > 0 && (entry.gen ?? 0) < targetGen) return true;
  return now - entry.at >= ttlFor(entry.value);
}

function startRead(due, owner, cx) {
  const run = {
    ids: [...due],
    startedAt: Date.now(),
    done: false,
    abandoned: false,
    owner,
    task: null,
  };
  for (const id of run.ids) activeRuns.set(id, run);
  try {
    run.task = cx.spawn(async () => {
      if (run.abandoned || owner.closed) { clearRun(run); return; }
      let parsed = null;
      try {
        parsed = await readQuotas(run.ids);
      } catch {
        parsed = null;
      } finally {
        if (!run.abandoned && !owner.closed) {
          const finished = Date.now();
          const commitGen = ++generation;
          for (const id of run.ids) {
            const value = parsed && typeof parsed[id] === "object" && parsed[id] ? parsed[id] : { state: "unknown" };
            records.set(id, { at: finished, value, gen: commitGen });
          }
          run.done = true;
        }
        clearRun(run);
      }
    });
  } catch (error) {
    run.abandoned = true;
    clearRun(run);
    throw error;
  }
  return run;
}

export class Subscriptions {
  constructor(options, cx) {
    this.details = options.quotaDetails === true;
    this.closed = false;
    this.width = 0;
    this.data = { ...(options.quotaData ?? {}) };
    this.syncFromCache();
    this.loading = false;
    this.loadingSince = 0;
    this.refreshSeq = 0;
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(15000, tick => {
      if (!this.closed && window()?.visible !== false) this.refresh(tick);
    });
  }

  close() {
    this.closed = true;
    this.refreshSeq++;
    this.loading = false;
    for (const [id, run] of activeRuns) {
      if (run.owner === this) {
        run.abandoned = true;
        activeRuns.delete(id);
        try { run.task?.cancel?.(); } catch {}
      }
    }
  }

  syncFromCache() {
    let updated = false;
    for (const { id } of agentPresets) {
      const sharedRec = records.get(id);
      if (!sharedRec?.at) continue;
      const local = this.data[id];
      const localAt = local?.at ?? 0;
      const newer = sharedRec.at > localAt || (sharedRec.at === localAt && (sharedRec.gen ?? 0) > (local?.gen ?? 0));
      if (newer) {
        this.data[id] = { at: sharedRec.at, value: sharedRec.value, gen: sharedRec.gen ?? 0 };
        updated = true;
      }
    }
    return updated;
  }

  refresh(cx, { force = false } = {}) {
    if (this.closed) return;
    if (this.syncFromCache() && !force) cx.notify();
    const now = Date.now();
    pruneStaleRuns(now);
    const ids = agentPresets.map(a => a.id);
    let targetGen = forceRequestedGen;
    if (force) {
      targetGen = ++generation;
      forceRequestedGen = Math.max(forceRequestedGen, targetGen);
    }
    const due = force ? ids : ids.filter(id => isDue(this.data[id], now, targetGen));
    if (!due.length) return;
    if (this.loading && !force && now - this.loadingSince < stalePendingTimeout) return;
    const seq = ++this.refreshSeq;
    this.loading = true;
    this.loadingSince = now;
    if (force) cx.notify();
    const needStart = due.filter(id => !isRunAlive(activeRuns.get(id), now));
    const startedByUs = new Set(needStart);
    try {
      if (needStart.length) startRead(needStart, this, cx);
    } catch (error) {
      if (this.refreshSeq === seq) this.loading = false;
      throw error;
    }
    cx.spawn(async task => {
      try {
        while (!this.closed && this.refreshSeq === seq) {
          const currentNow = Date.now();
          pruneStaleRuns(currentNow);
          const pending = due.filter(id => isDue(records.get(id), currentNow, targetGen));
          if (!pending.length) break;
          const retryIds = pending.filter(id => !startedByUs.has(id) && !isRunAlive(activeRuns.get(id), currentNow));
          if (retryIds.length) {
            for (const id of retryIds) startedByUs.add(id);
            startRead(retryIds, this, task);
          }
          const runs = [...new Set(pending.map(id => activeRuns.get(id)).filter(Boolean))];
          if (!runs.length) break;
          while (!this.closed && this.refreshSeq === seq && runs.some(run => isRunAlive(run))) {
            await task.sleep(waitStep);
          }
          if (this.closed || this.refreshSeq !== seq) return;
          this.syncFromCache();
          if (runs.every(run => run.done)) break;
          if (pending.every(id => startedByUs.has(id) || isRunAlive(activeRuns.get(id)))) break;
        }
      } finally {
        if (this.refreshSeq === seq) {
          this.syncFromCache();
          this.loading = false;
          if (!this.closed) task.notify();
        }
      }
    });
  }

  open() {
    openOverlay({ mod: "herdr-ru-en", kind: "popup", width: 400, height: 476,
      props: { part: "status", quotaDetails: true, quotaData: this.data } });
  }

  strip(t, remote) {
    this.syncFromCache();
    const title = tr(remote ? "Local limits" : "Limits");
    const visible = quotaSummary(this.data, this.width);
    const showPeriod = this.width >= 106 + visible.length * 183;
    const button = (id, hint) => Button.new(id).tab_index(0).flex().h(24).px(5).gap(6).items_center()
      .rounded(5).min_w(0).cursor_pointer().hover(s => s.bg(t.hover))
      .tooltip(hint).accessibility_label(hint).on_click((_e, cx) => {
        if (cx) this.refresh(cx);
        this.open();
      });
    return h_flex().id("quota-strip").flex_1().min_w(0).gap(5).items_center().justify_center()
      .on_size_change((size, cx) => {
        const width = Math.round(size.width / settings().zoom);
        if (width !== this.width) { this.width = width; cx.notify(); }
      })
      .child(button("all-quotas", tr("Remaining limits on this computer")).flex_none()
        .text_color(t.muted).child(title).child(icon("chevron-down", 12)))
      .children(visible.map(({ agent, row, summary, value }) => {
        const hint = agent.name + " · " + tr("Remaining limits") + "\n" + describe(value);
        const color = levelColor(t, row?.left);
        return button("quota-" + agent.id, hint)
          .child(div().flex_none().text_color(t.muted).child(agent.name))
          .when(showPeriod && Boolean(row?.minutes), el => el.child(
            div().flex_none().text_size(11).text_color(t.dim).child(period(row))))
          .when(Boolean(row), el => el.child(meter(t, { value: row.left, width: 36, color })))
          .child(div().min_w(0).max_w(row ? 44 : 79).truncate().font_family("Cascadia Mono").text_size(11.5)
            .text_color(row?.left <= 25 ? color : t.foreground).child(summary));
      }));
  }

  panel() {
    this.syncFromCache();
    const t = theme();
    const latest = Math.max(0, ...agentPresets.map(agent => this.data[agent.id]?.at ?? 0));
    const ago = updatedAgo(latest);
    const showScale = agentPresets.some(agent => quotaRows(this.data[agent.id]?.value).some(row => windowLeft(row) !== null));
    return v_flex().id("quota-details").size_full().p(14).gap(8).bg(t.popover)
      .text_size(12.5).text_color(t.foreground).overflow_y_scrollbar()
      .child(h_flex().flex_none().items_center().gap(8)
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().font_semibold().text_size(14).truncate().child(tr("Remaining limits on this computer")))
          .when(Boolean(ago), el => el.child(div().text_size(11).text_color(t.dim).child(ago))))
        .child(this.loading ? icon("spinner").spin(1000).text_color(t.muted) :
          iconButton(t, "quota-refresh", tr("Refresh limits"), "↻", (_e, cx) => this.refresh(cx, { force: true }))))
      .when(showScale, el => el.child(h_flex().flex_none().gap(7).items_center().text_size(11).text_color(t.muted)
        .child(div().w(14).h(5).rounded(2).bg(t.done)).child(tr("Remaining quota"))
        .child(div().w(2).h(10).ml(6).rounded(1).bg(t.foreground))
        .child(tr("Time left until reset"))))
      .children(agentPresets.map(agent => this.card(agent, this.data[agent.id]?.value, t)));
  }

  card(agent, value, t) {
    const rows = quotaRows(value);
    const head = h_flex().gap(8).items_center().child(div().flex_1().font_semibold().child(agent.name));
    if (!rows.length) {
      const summary = describe(value);
      return head.p(10).rounded(7).flex_none().bg(t.surface)
        .child(div().min_w(0).truncate().tooltip(summary).text_color(value?.balances ? t.foreground : t.dim).child(summary));
    }
    return v_flex().flex_none().gap(10).p(10).rounded(7).bg(t.surface)
      .child(head)
      .children(rows.map(row => {
        const color = levelColor(t, row.left), ahead = windowLeft(row);
        const label = [row.prefix, period(row)].filter(Boolean).join(" · ") || tr("Remaining quota");
        return v_flex().gap(5).flex_none()
          .child(h_flex().gap(8).items_center().text_size(11.5)
            .child(div().flex_1().min_w(0).truncate().tooltip(label).text_color(t.muted).child(label))
            .when(Boolean(resetText(row)), el => el.child(div().flex_none().text_color(t.dim).child(resetText(row))))
            .child(div().w(40).flex_none().text_right().font_family("Cascadia Mono").text_color(color).child(pct(row))))
          .child(meter(t, { value: row.left, height: 6, color, marker: ahead }));
      }));
  }
}

const MONTHS = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  ru: ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"],
};

function resetText(row) {
  const time = row.reset > 0 ? new Date(row.reset * 1000) : null;
  if (!time || !Number.isFinite(time.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  const month = MONTHS[language() === "ru" ? "ru" : "en"][time.getMonth()];
  return tr("Resets") + " " + `${time.getDate()} ${month}, ${pad(time.getHours())}:${pad(time.getMinutes())}`;
}

function quotaRows(result) {
  if (!result || result.state !== "ok" || !Array.isArray(result.rows)) return [];
  return result.rows.filter(row => Number.isFinite(row?.left) && row.left >= 0 && row.left <= 100)
    .map(row => ({ ...row, prefix: row.group ? groupLabel(row.group) : "" }))
    .sort((a, b) => a.prefix.localeCompare(b.prefix) || a.minutes - b.minutes);
}

// Equal outer slots keep the limits on the window axis even with a long
// branch or machine name on one side and only a shortcut on the other.
export function statusLayout(width) {
  const padding = width < 600 ? 6 : 12;
  const gap = width < 600 ? 6 : 12;
  const room = Math.max(0, width - 2 * (padding + gap));
  const side = Math.max(0, Math.floor(Math.min(room / 4, (room - 108) / 2)));
  return { padding, gap, side };
}

export default class WorkspaceStatus {
  init(options, cx) {
    this.quotas = new Subscriptions(options, cx);
    this.width = 1000;
  }

  close() {
    this.quotas?.close();
  }

  render() {
    if (this.quotas.details) return this.quotas.panel();
    const t = theme(), space = spaces().find(s => s.active);
    const ssh = sshProject(space);
    const host = space?.machine ?? ssh?.target;
    const title = host || tr("This computer");
    const location = [title, ssh?.folder ?? space?.folder].filter(Boolean).join(" · ");
    const { padding, gap, side } = statusLayout(this.width);
    const activity = space && projectActivity(space, agents().filter(agent => agent.space === space.id));
    const showAgents = activity && side >= 110;
    const branch = !ssh && space?.branch && side >= (showAgents ? 188 : 96);
    const showHost = side >= 125 && (!branch || side >= 290 || host);
    const compact = side < 155;
    const shortcut = globalShortcut("app.palette");
    const hint = [tr("Command palette"), shortcut].filter(Boolean).join(" · ");
    return h_flex().size_full().min_w(0).px(padding).gap(gap)
      .items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(12).text_color(t.muted)
      .on_size_change((size, cx) => {
        const width = Math.round(size.width / settings().zoom);
        if (width !== this.width) { this.width = width; cx.notify(); }
      })
      .child(h_flex().id("status-left").w(side).min_w(0).flex_none().items_center().gap(10).overflow_hidden()
        .child(h_flex().id("status-host").min_w(0).items_center().gap(6).tooltip(location).accessibility_label(location)
          .child(icon(host ? "server" : "monitor", 14))
          .when(Boolean(showHost), el => el.child(div().min_w(0).max_w(145).truncate().child(title))))
        .when(Boolean(branch), el => el.child(
          h_flex().id("status-branch").min_w(0).gap(5).items_center().tooltip(space.branch)
            .child(icon("branch", 14))
            .child(div().min_w(0).max_w(150).truncate().text_ellipsis_middle().child(space.branch))))
        .when(Boolean(showAgents), el => el.child(
          h_flex().id("status-agents").gap(5).flex_none().items_center().tooltip(activity.hint).accessibility_label(activity.hint)
            .child(agentDot(t, activity.state))
            .when(side >= 320, row => row.child(activity.label).child(div().text_color(t.dim).child("·")))
            .when(side >= 194, row => row.child(tr("Working")))
            .child(div().font_family("Cascadia Mono").text_size(11.5).text_color(activity.counts.working ? t.working : t.muted)
              .child(side >= 320 ? String(activity.counts.working) : activity.counts.working + "/" + activity.total)))))
      .child(this.quotas.strip(t, Boolean(space?.machine)))
      .child(h_flex().id("status-right").w(side).min_w(0).flex_none().items_center().justify_end()
        .child(Button.new("palette").tab_index(0).flex().h(24).px(5).gap(8).min_w(0).items_center()
          .rounded(5).text_color(t.muted).cursor_pointer().tooltip(hint).accessibility_label(hint)
          .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(() => run("app.palette"))
          .when(compact, el => el.child("⋯"))
          .when(!compact, el => el.child(tr("Commands"))
            .when(Boolean(shortcut), button => button.child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(shortcut))))));
  }
}
