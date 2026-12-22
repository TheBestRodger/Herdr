import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, openOverlay, theme, window } from "herdr";
import { language } from "./language.js";
import { levelColor, meter, windowLeft } from "./infographics.js";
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
      const reset = resetText(row);
      details.push([prefix.trim(), period(row), pct(row)].filter(Boolean).join(" ") + (reset ? " · " + reset : ""));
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

  button(id, caption, hint, t) {
    return h_flex().id(id).px(4).h(20).gap(6).items_center().rounded(4).min_w(0).cursor_pointer()
      .hover(s => s.bg(t.hover)).tooltip(hint).accessibility_label(hint)
      .on_click(() => openOverlay({ mod: "herdr-ru-en", kind: "popup", width: 400, height: 380,
        props: { part: "status", quotaDetails: true, quotaData: this.data } })).child(caption);
  }

  // Name, a gauge of the scarcest window with a tick for the time still ahead, and its share.
  chip(agent, value, t, wide) {
    const rows = quotaRows(value);
    if (rows.length) {
      const row = rows.reduce((low, r) => (r.left < low.left ? r : low));
      const color = levelColor(t, row.left);
      return h_flex().min_w(0).gap(6).items_center()
        .child(div().flex_none().text_color(t.muted).child(agent.name))
        .child(meter(t, { value: row.left, width: wide ? 46 : 32, color, marker: windowLeft(row) }))
        .child(div().flex_none().font_family("Cascadia Mono").text_size(11).text_color(row.left <= 25 ? color : t.foreground).child(pct(row)));
    }
    const { summary } = describe(value);
    const ok = value?.state === "ok";
    return h_flex().min_w(0).gap(6).items_center()
      .child(div().flex_none().text_color(t.muted).child(agent.name))
      .child(div().min_w(0).truncate().when(ok, el => el.font_family("Cascadia Mono").text_size(11).text_color(t.foreground))
        .when(!ok, el => el.text_color(t.dim)).child(summary));
  }

  strip(t, width, remote) {
    this.syncFromCache();
    const title = remote ? translate("Local limits", "Лимиты ПК") : limitsTitle();
    if (width < 790) return this.button("all-quotas", translate("Limits", "Лимиты"), title, t);
    return h_flex().flex_1().min_w(0).items_center().gap(width < 1100 ? 2 : 8).overflow_hidden()
      .child(div().flex_none().text_color(t.dim).child(remote ? title : translate("Left", "Осталось")))
      .children(agentPresets.map(agent => {
        const val = this.data[agent.id]?.value;
        const { details } = describe(val);
        const hint = agent.name + " · " + title + "\n" + details.join("\n");
        return this.button("quota-" + agent.id, this.chip(agent, val, t, width >= 1100), hint, t);
      }));
  }

  panel() {
    const t = theme();
    const latest = Math.max(0, ...agentPresets.map(agent => this.data[agent.id]?.at ?? 0));
    const ago = updatedAgo(latest);
    return v_flex().id("quota-details").size_full().p(14).gap(10).bg(t.popover)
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
      .child(h_flex().flex_none().gap(12).items_center().text_size(10.5).text_color(t.dim)
        .when(Boolean(ago), el => el.child(div().flex_1().min_w(0).truncate().child(ago)))
        .child(h_flex().flex_none().gap(5).items_center()
          .child(div().w(2).h(10).rounded(1).bg(t.foreground))
          .child(translate("time left in the window", "остаток времени окна"))))
      .children(agentPresets.map(agent => this.card(agent, this.data[agent.id]?.value, t)));
  }

  card(agent, value, t) {
    const rows = quotaRows(value);
    const head = h_flex().gap(8).items_center().child(div().flex_1().font_semibold().child(agent.name));
    if (!rows.length) {
      const { summary } = describe(value);
      const balance = Boolean(value?.balances);
      return v_flex().flex_none().gap(4).p(10).rounded(8).bg(t.surface)
        .child(head.child(div().when(balance, el => el.font_family("Cascadia Mono"))
          .text_color(balance ? t.done : t.dim).child(summary)));
    }
    return v_flex().flex_none().gap(7).p(10).rounded(8).bg(t.surface)
      .child(head)
      .children(rows.map(row => {
        const color = levelColor(t, row.left);
        const ahead = windowLeft(row);
        // Spending faster than the window passes: what's left ends before the reset.
        const fast = ahead !== null && row.left + 10 < ahead;
        return v_flex().gap(3)
          .child(h_flex().gap(8).items_center().text_size(11)
            .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child([row.prefix, period(row)].filter(Boolean).join(" ")))
            .when(Boolean(resetText(row)), el => el.child(div().flex_none().text_color(t.dim).child(resetText(row))))
            .child(div().w(38).flex_none().text_right().font_family("Cascadia Mono").text_color(color).child(pct(row))))
          .child(meter(t, { value: row.left, width: 336, height: 6, color, marker: ahead }))
          .when(fast, el => el.child(div().text_size(10.5).text_color(t.blocked)
            .child(translate("Spending faster than the window resets", "Расход быстрее, чем идёт окно"))));
      }));
  }
}

// The app's JS engine ignores toLocaleString's locale and options, so the date is put together here.
const MONTHS = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  ru: ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"],
};

function resetText(row) {
  const time = row.reset > 0 ? new Date(row.reset * 1000) : null;
  if (!time || !Number.isFinite(time.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  const month = MONTHS[language() === "ru" ? "ru" : "en"][time.getMonth()];
  return translate("resets ", "сброс ") + `${time.getDate()} ${month}, ${pad(time.getHours())}:${pad(time.getMinutes())}`;
}

function quotaRows(result) {
  if (!result || result.state !== "ok" || !Array.isArray(result.rows)) return [];
  return result.rows.filter(row => Number.isFinite(row.left))
    .map(row => ({ ...row, prefix: row.group ? groupLabel(row.group) : "" }))
    .sort((a, b) => a.prefix.localeCompare(b.prefix) || a.minutes - b.minutes);
}
