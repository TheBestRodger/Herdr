import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, openOverlay, theme, window } from "herdr";
import { language } from "./language.js";
import { agentPresets } from "./projects.js";

const interval = 5 * 60 * 1000;
const backoffInterval = 30 * 60 * 1000;
const translate = (en, ru) => language() === "ru" ? ru : en;
const limitsTitle = () => translate("Remaining limits", "Остаток лимитов");
const statuses = {
  loading: ["…", "…"], signin: ["sign in", "нужен вход"], key: ["no key", "нет ключа"],
  badKey: ["check key", "проверьте ключ"], api: ["API billing", "оплата по API"],
  missing: ["not installed", "не установлен"], unknown: ["unavailable", "нет данных"],
};

function ttlFor(value) {
  return value?.state === "missing" || value?.state === "api" ? backoffInterval : interval;
}

function minLeftPercent(result) {
  if (!result || result.state !== "ok" || !Array.isArray(result.rows) || !result.rows.length) return null;
  let min = Infinity;
  for (const row of result.rows) {
    if (Number.isFinite(row.left) && row.left < min) min = row.left;
  }
  return Number.isFinite(min) ? min : null;
}

function updatedAgo(at) {
  if (!at) return "";
  const mins = Math.floor((Date.now() - at) / 60000);
  if (mins < 1) return translate("updated just now", "обновлено только что");
  if (mins < 60) return translate(`updated ${mins}m ago`, `обновлено ${mins} мин назад`);
  const hours = Math.floor(mins / 60);
  return translate(`updated ${hours}h ago`, `обновлено ${hours} ч назад`);
}

function period(row) {
  const m = row.minutes;
  if (!(m > 0)) return row.label || "";
  if (m % 1440 === 0) return (m / 1440) + translate("d", "д");
  if (m % 60 === 0) return (m / 60) + translate("h", "ч");
  return m + translate("m", "м");
}

function pct(row) {
  const value = row.left;
  if (value > 0 && value < 1) return "<1%";
  return Math.round(value) + "%";
}

function groupLabel(group) {
  return ({ "Gemini Models": "Gemini", "Claude and GPT models": "Claude/GPT" })[group] ?? group;
}

function describe(result) {
  if (!result || result.state !== "ok") {
    const status = statuses[result?.state ?? "loading"] ?? statuses.unknown;
    return { summary: translate(...status), details: [translate(...status)] };
  }
  if (result.balances) {
    const amounts = result.balances.map(b => b.amount + " " + b.currency);
    return { summary: amounts.join(" / "), details: amounts };
  }
  const groups = new Map();
  for (const row of result.rows) {
    if (!groups.has(row.group)) groups.set(row.group, []);
    groups.get(row.group).push(row);
  }
  const summaries = [], details = [];
  for (const [group, rows] of groups) {
    rows.sort((a, b) => a.minutes - b.minutes);
    const prefix = group ? groupLabel(group) + " " : "";
    summaries.push(prefix + rows.map(row => [period(row), pct(row)].filter(Boolean).join(" ")).join(" / "));
    for (const row of rows) {
      const time = row.reset > 0 ? new Date(row.reset * 1000) : null;
      const reset = time && Number.isFinite(time.getTime()) ? translate(" · resets ", " · сброс ") +
        time.toLocaleString(language() === "ru" ? "ru-RU" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
      details.push([prefix.trim(), period(row), pct(row)].filter(Boolean).join(" ") + reset);
    }
  }
  return { summary: summaries.join(" · "), details };
}

// Herdr may mount the footer and its detail popup at the same time.
// Share only the normalized results and in-flight reads between those views.
const records = new Map();
let batchPending = null;

async function updateMany(ids, { force = false } = {}) {
  const now = Date.now();
  const due = ids.filter(id => {
    const prev = records.get(id);
    if (prev?.pending) return false;
    return force || !prev || now - prev.at >= ttlFor(prev.value);
  });
  if (due.length) {
    const run = (async () => {
      let parsed = null;
      try {
        const file = appHome() + "/mods/herdr-ru-en/quota-reader.cjs";
        const response = await exec("node", [file, "all", ...due], { timeout: 35000 });
        if (response.code !== 0) throw new Error("quota reader");
        parsed = JSON.parse(response.stdout);
      } catch {
        parsed = null;
      }
      const finished = Date.now();
      for (const id of due) {
        const rec = records.get(id);
        if (!rec) continue;
        rec.value = parsed && typeof parsed[id] === "object" && parsed[id] ? parsed[id] : { state: "unknown" };
        rec.at = finished;
        rec.pending = null;
      }
    })();
    batchPending = run;
    for (const id of due) {
      const prev = records.get(id);
      const rec = { at: prev?.at ?? 0, value: prev?.value, pending: run };
      records.set(id, rec);
    }
    try { await run; } finally { if (batchPending === run) batchPending = null; }
  }
  const wait = [...new Set(ids.map(id => records.get(id)?.pending).filter(Boolean))];
  if (wait.length) await Promise.all(wait);
  return Object.fromEntries(ids.map(id => {
    const rec = records.get(id);
    return [id, { at: rec?.at ?? 0, value: rec?.value }];
  }));
}

export class Subscriptions {
  constructor(options, cx) {
    this.details = options.quotaDetails === true;
    this.data = { ...(options.quotaData ?? {}) };
    this.syncFromCache();
    this.loading = false;
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(15000, tick => {
      if (window()?.visible !== false) this.refresh(tick);
    });
  }

  syncFromCache() {
    let updated = false;
    for (const { id } of agentPresets) {
      const sharedRec = records.get(id);
      if (sharedRec?.at && sharedRec.at > (this.data[id]?.at ?? 0)) {
        this.data[id] = { at: sharedRec.at, value: sharedRec.value };
        updated = true;
      }
    }
    return updated;
  }

  refresh(cx, { force = false } = {}) {
    if (this.syncFromCache() && !force) cx.notify();
    const now = Date.now();
    const ids = agentPresets.map(a => a.id);
    const due = force ? ids : ids.filter(id => now - (this.data[id]?.at ?? 0) >= ttlFor(this.data[id]?.value));
    if (!due.length || (this.loading && !force)) return;
    this.loading = true;
    if (force) cx.notify();
    cx.spawn(async task => {
      try {
        const next = await updateMany(due, { force });
        Object.assign(this.data, next);
      } finally {
        this.loading = false;
        task.notify();
      }
    });
  }

  button(id, caption, hint, t, color) {
    return div().id(id).px(3).rounded(3).min_w(0).truncate().cursor_pointer()
      .when(Boolean(color), el => el.text_color(color))
      .hover(s => s.bg(t.hover)).tooltip(hint).accessibility_label(hint)
      .on_click(() => openOverlay({ mod: "herdr-ru-en", kind: "popup", width: 390, height: 345,
        props: { part: "status", quotaDetails: true, quotaData: this.data } })).child(caption);
  }

  strip(t, width, remote) {
    this.syncFromCache();
    const title = remote ? translate("Local limits", "Лимиты ПК") : limitsTitle();
    if (width < 790) return this.button("all-quotas", translate("Limits", "Лимиты"), title, t);
    return h_flex().flex_1().min_w(0).items_center().gap(width < 1100 ? 4 : 9).overflow_hidden()
      .child(div().flex_none().text_color(t.dim).child(remote ? title : translate("Left", "Осталось")))
      .children(agentPresets.map(agent => {
        const val = this.data[agent.id]?.value;
        const { summary, details } = describe(val);
        const minLeft = minLeftPercent(val);
        const color = minLeft !== null ? (minLeft <= 10 ? t.ansi1 : minLeft <= 25 ? t.blocked : null) : null;
        const hint = agent.name + " · " + title + "\n" + details.join("\n");
        return this.button("quota-" + agent.id, agent.name + " " + summary, hint, t, color);
      }));
  }

  panel() {
    const t = theme();
    const latest = Math.max(0, ...agentPresets.map(agent => this.data[agent.id]?.at ?? 0));
    const ago = updatedAgo(latest);
    return v_flex().id("quota-details").size_full().p(14).gap(8).bg(t.popover)
      .text_size(12).text_color(t.foreground).overflow_y_scrollbar()
      .child(h_flex().flex_none().items_center().gap(8)
        .child(div().flex_1().min_w(0).font_semibold().truncate()
          .child(translate("Remaining limits on this computer", "Остаток лимитов на этом компьютере")))
        .child(div().id("quota-refresh").h(22).px(7).flex().flex_none().items_center().justify_center()
          .rounded(5).border_1().border_color(t.border).bg(t.surface).text_size(11)
          .text_color(this.loading ? t.dim : t.muted)
          .when(!this.loading, el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => this.refresh(cx, { force: true })))
          .tooltip(translate("Refresh limits", "Обновить лимиты"))
          .child(this.loading ? "…" : "↻")))
      .when(Boolean(ago), el => el.child(div().text_size(10.5).text_color(t.dim).child(ago)))
      .children(agentPresets.map(agent => {
        const { details } = describe(this.data[agent.id]?.value);
        return v_flex().flex_none().gap(2).child(div().font_semibold().child(agent.name))
          .children(details.map(line => div().text_color(t.muted).child(line)));
      }));
  }
}
