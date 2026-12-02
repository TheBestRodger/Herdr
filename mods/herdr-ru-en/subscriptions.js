import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, openOverlay, theme, window } from "herdr";
import { language } from "./language.js";
import { agentPresets } from "./projects.js";

const interval = 5 * 60 * 1000;
const translate = (en, ru) => language() === "ru" ? ru : en;
const limitsTitle = () => translate("Remaining limits", "Остаток лимитов");
const statuses = {
  loading: ["…", "…"], signin: ["sign in", "нужен вход"], key: ["no key", "нет ключа"],
  badKey: ["check key", "проверьте ключ"], api: ["API billing", "оплата по API"],
  missing: ["not installed", "не установлен"], unknown: ["unavailable", "нет данных"],
};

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
async function update(id) {
  const previous = records.get(id);
  if (previous?.pending) return previous.pending;
  if (previous && Date.now() - previous.at < interval) return previous;
  const record = { at: previous?.at ?? 0, value: previous?.value };
  records.set(id, record);
  record.pending = (async () => {
    try {
      const file = appHome() + "/mods/herdr-ru-en/quota-reader.cjs";
      const response = await exec("node", [file, id], { timeout: 35000 });
      if (response.code !== 0) throw new Error("quota reader");
      record.value = JSON.parse(response.stdout);
    } catch { record.value = { state: "unknown" }; }
    record.at = Date.now();
    record.pending = null;
    return record;
  })();
  return record.pending;
}

export class Subscriptions {
  constructor(options, cx) {
    this.details = options.quotaDetails === true;
    this.data = { ...(options.quotaData ?? {}) };
    this.loading = new Set();
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(15000, tick => {
      if (window()?.visible !== false) this.refresh(tick);
    });
  }

  refresh(cx) {
    for (const { id } of agentPresets) {
      if (this.loading.has(id) || Date.now() - (this.data[id]?.at ?? 0) < interval) continue;
      this.loading.add(id);
      cx.spawn(async task => {
        try {
          const { at, value } = await update(id);
          this.data[id] = { at, value };
        } finally {
          this.loading.delete(id);
          task.notify();
        }
      });
    }
  }

  button(id, caption, hint, t) {
    return div().id(id).px(3).rounded(3).min_w(0).truncate().cursor_pointer()
      .hover(s => s.bg(t.hover)).tooltip(hint).accessibility_label(hint)
      .on_click(() => openOverlay({ mod: "herdr-ru-en", kind: "popup", width: 390, height: 325,
        props: { part: "status", quotaDetails: true, quotaData: this.data } })).child(caption);
  }

  strip(t, width, remote) {
    const title = remote ? translate("Local limits", "Лимиты ПК") : limitsTitle();
    if (width < 790) return this.button("all-quotas", translate("Limits", "Лимиты"), title, t);
    return h_flex().flex_1().min_w(0).items_center().gap(width < 1100 ? 4 : 9).overflow_hidden()
      .child(div().flex_none().text_color(t.dim).child(remote ? title : translate("Left", "Осталось")))
      .children(agentPresets.map(agent => {
        const { summary, details } = describe(this.data[agent.id]?.value);
        const hint = agent.name + " · " + title + "\n" + details.join("\n");
        return this.button("quota-" + agent.id, agent.name + " " + summary, hint, t);
      }));
  }

  panel() {
    const t = theme();
    return v_flex().id("quota-details").size_full().p(14).gap(8).bg(t.popover)
      .text_size(12).text_color(t.foreground).overflow_y_scrollbar()
      .child(div().font_semibold().child(translate("Remaining limits on this computer", "Остаток лимитов на этом компьютере")))
      .children(agentPresets.map(agent => {
        const { details } = describe(this.data[agent.id]?.value);
        return v_flex().flex_none().gap(2).child(div().font_semibold().child(agent.name))
          .children(details.map(line => div().text_color(t.muted).child(line)));
      }));
  }
}
