import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { agentOptionLabels } from "./agent-options.js";
import { withCodexModels } from "./codex-models.js";
import { tr } from "./language.js";
import { agents, reviewFocuses, reviewStrategies } from "./pipelines.js";

const statuses = {
  queued: ["Queued", "muted"], starting: ["Starting", "working"], working: ["Working", "working"],
  blocked: ["Needs you", "blocked"], error: ["Failed", "ansi1"], done: ["Done", "done"],
  skipped: ["Skipped", "muted"], paused: ["Paused", "blocked"], cancelled: ["Cancelled", "muted"],
};
const phases = {
  implement: "Implementation", review: "Review", assess: "Cross-check", reconsider: "Discussion",
  decide: "Decisions", fix: "Fixes", test: "Tests",
};
const verdicts = {
  fix: ["Fix", "accent"], extra: ["Optional", "muted"], out: ["Outside this PR", "muted"],
  reject: ["Not reproduced", "ansi1"], unsure: ["Insufficient evidence", "blocked"],
};
// A team can dispute hundreds of findings with up to ten comments each.
// The scroll area lays out only this page and resets for a new decision list.
const perPage = 4;
const pages = new WeakMap();

function duration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000)), hours = Math.floor(seconds / 3600);
  const two = n => String(n).padStart(2, "0");
  return (hours ? hours + ":" : "") + two(Math.floor(seconds / 60) % 60) + ":" + two(seconds % 60);
}

function usage(roles) {
  // Never sum billed usage and estimates. Without complete usage data, show
  // only the approximate size of the prompts sent by the orchestrator.
  const sent = roles.filter(role => role.inputChars > 0 || Number.isFinite(role.tokens));
  if (!sent.length) return "";
  const actual = sent.every(role => Number.isFinite(role.tokens));
  const total = sent.reduce((sum, role) => sum + (actual ? role.tokens : role.inputChars), 0);
  const count = String(actual ? total : Math.ceil(total / 3)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (actual ? tr("Tokens") + " " : tr("Estimated input tokens") + " ≈ ") + count;
}

function button(t, engine, action, label, { key, hint, selected, primary, onClick } = {}) {
  const text = (selected ? "✓ " : "") + label;
  return Button.new("run-" + action + (key ? "-" + key : "")).tab_index(0).flex_none()
    .h(27).px(9).items_center().justify_center().rounded(6).border_1()
    .border_color(primary ? t.solid : selected ? t.accent : t.border)
    .bg(primary ? t.solid : selected ? t.selected : t.surface)
    .text_size(12).font_medium().text_color(primary ? t.solid_foreground : action === "cancel" ? t.ansi1 : t.foreground)
    .cursor_pointer().hover(style => style.bg(primary ? t.solid : t.hover))
    .accessibility_label(selected && hint ? "✓ " + hint : hint || text).when(Boolean(hint), el => el.tooltip(hint))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(onClick || ((_event, cx) => engine.action(action, key, cx))).child(text);
}

function badge(t, status, progress) {
  const [label, tone] = statuses[status];
  const percent = status === "working" && Number.isFinite(progress) ? " · " + Math.round(progress) + "%" : "";
  return h_flex().flex_none().items_center().gap(5).h(21).px(7).rounded(6)
    .bg(t[tone] + "1A").text_color(t[tone]).text_size(11.5).font_medium()
    .child(div().size(6).rounded(3).bg(t[tone])).child(tr(label) + percent);
}

function tracker(t, { config, roles, visited }, phase, status) {
  const steps = [];
  if (config.mode === "implement-first") steps.push("implement");
  steps.push("review");
  if (config.reviewStrategy === "consensus") {
    const comparison = visited?.has("assess") && !visited.has("reconsider") ? "assess" : "reconsider";
    steps.push(["assess", "reconsider", "decide"].includes(phase) ? phase : comparison);
  }
  steps.push("fix");
  if (roles.some(role => role.stage === "test")) steps.push("test");
  const index = phase === "complete" ? steps.length : steps.indexOf(phase);
  return h_flex().flex_none().gap(5).children(steps.map((step, i) => {
    const active = i === index, skipped = i < index && visited && !visited.has(step);
    const past = i < index && !skipped;
    const color = active ? t[statuses[status][1]] : past ? t.done : t.border;
    return v_flex().flex_1().min_w(0).gap(4)
      .child(div().h(4).rounded(2).bg(color))
      .child(div().truncate().text_size(11.5).text_color(active ? t.foreground : t.muted)
        .when(active, el => el.font_semibold())
        .when(Boolean(skipped), el => el.tooltip(tr("Skipped")))
        .child((past ? "✓ " : skipped ? "— " : "") + tr(phases[step])));
  }));
}

function agentRow(t, engine, role, canRetry) {
  const { stage, status, round, address, message, elapsedMs, labels, model } = role;
  const name = tr(role.role) + (round ? " " + round : "");
  const focus = reviewFocuses.find(item => item.id === role.focus);
  const settings = role.native ? tr("Server launcher controls model and permissions")
    : [tr(labels.effort.label), tr(labels.permission.label)].join(" · ");
  const detail = usage([role]) || (role.native || focus ? settings : tr("Reasoning") + " · " + tr(labels.effort.label));
  const attention = status === "error" || status === "blocked";
  const color = t[statuses[status][1]];
  const time = elapsedMs || role.startedAt != null ? duration(elapsedMs) : "—";
  return v_flex().flex_none().px(9).py(7).gap(5).rounded(7).border_1().bg(t.raised)
    .border_color(attention ? color : t.border)
    .child(h_flex().items_center().gap(9)
      .child(div().w(3).h(33).rounded(2).flex_none().bg(color))
      .child(v_flex().w(116).flex_none().gap(2)
        .child(div().truncate().font_medium().text_size(12.5).child(name))
        .child(div().truncate().text_size(11.5).text_color(t.muted)
          .child(tr(focus?.label ?? labels?.permission.label ?? "Server"))))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().font_medium().text_size(12.5).tooltip(model + " · " + settings).child(model))
        .child(div().truncate().text_size(11.5).text_color(t.muted).tooltip(detail).child(detail)))
      .child(badge(t, status, role.progress))
      .child(div().w(55).flex_none().text_right().text_size(12).text_color(t.muted).child(time))
      .when(canRetry && status === "error", el => el.child(button(t, engine, "retry", tr("Retry"), {
        key: stage, hint: tr("Retry") + " · " + name,
      })))
      .child(address ? button(t, engine, "show", "↗", {
        key: stage, hint: [tr("Terminal"), name, address].join(" · "),
      }).w(28) : div().w(28).flex_none()))
    .when(Boolean(message), el => el.child(div().pl(12).text_size(11.5).text_color(attention ? color : t.muted)
      .when(!attention, line => line.truncate().tooltip(message)).child(message)));
}

function finding(t, engine, { id, title, location, reason, votes = [], choice }, team) {
  const option = (action, label) => button(t, engine, action, tr(label), {
    key: id, selected: choice === action, hint: tr(label) + " · " + id,
  });
  const test = id === "T1";
  return v_flex().flex_none().p(10).gap(6).rounded(8).border_1().bg(t.raised)
    .border_color(choice ? t.border : t.blocked + "80")
    .child(div().text_size(13).font_semibold().child(test ? title : id + " · " + title))
    .when(Boolean(location), el => el.child(div().text_size(11.5).truncate().tooltip(location).text_color(t.accent).child(location)))
    .child(div().text_size(12).text_color(t.foreground).child(reason))
    .children(votes.map(({ round, verdict, reason }) => {
      const [label, tone] = verdicts[verdict];
      const model = team.find(role => role.round === round)?.model;
      const reviewer = [tr("Reviewer") + " " + round, model].filter(Boolean).join(" · ");
      return v_flex().flex_none().gap(3).pt(6).border_t_1().border_color(t.border)
        .child(h_flex().gap(6).items_center().text_size(11.5).font_medium()
          .child(div().flex_1().min_w(0).truncate().tooltip(reviewer).child(reviewer))
          .child(div().flex_none().px(6).py(2).rounded(5).bg(t[tone] + "1A").text_color(t[tone]).child(tr(label))))
        .child(div().text_size(12).text_color(t.muted).child(reason));
    }))
    .child(h_flex().items_center().gap(6)
      .child(option("accept", test ? "Fix and retest" : "Accept"))
      .child(option("skip", test ? "Stop run" : "Skip")));
}

function pageControls(t, engine, start) {
  const { decisions } = engine;
  const range = n => (n + 1) + "–" + Math.min(n + perPage, decisions.length) + "/" + decisions.length;
  const arrow = (text, next) => button(t, engine, "page", text, {
    key: String(next), hint: tr("Disputed findings") + " · " + range(next),
    onClick: (_event, cx) => { pages.set(decisions, next); cx.notify(); },
  });
  return h_flex().items_center().gap(6)
    .when(start > 0, el => el.child(arrow("←", start - perPage)))
    .child(div().text_size(11.5).text_color(t.muted).child(range(start)))
    .when(start + perPage < decisions.length, el => el.child(arrow("→", start + perPage)));
}

export function runView(engine, cx) {
  const t = theme(), { config, roles, compact, paused, phase, decisions } = engine;
  const finished = phase === "complete" || phase === "cancelled";
  const deciding = phase === "decide";
  const failedTest = deciding && decisions[0]?.id === "T1";
  const step = failedTest ? "test" : phase;
  const status = finished ? (phase === "complete" ? "done" : "cancelled")
    : paused ? "paused" : roles.some(role => role.status === "error") ? "error"
    : deciding || roles.some(role => role.status === "blocked") ? "blocked" : "working";
  const strategy = reviewStrategies.find(item => item.id === config.reviewStrategy);
  const subtitle = compact && phases[step] ? phases[step] : strategy?.label;
  const { machine, target, folder } = config.project;
  const path = [machine ?? target, folder].filter(Boolean).join(" · ");
  const title = h_flex().flex_none().gap(10).items_center()
    .child(div().flex_1().min_w(0).truncate().text_ellipsis_middle().text_size(14).font_semibold().tooltip(path).child(path))
    .when(Boolean(subtitle), el => el.child(div().flex_none().text_color(t.muted).child(tr(subtitle))))
    .child(badge(t, status))
    .child(div().flex_none().font_medium().child(duration((engine.endedAt ?? engine.now?.() ?? Date.now()) - engine.startedAt)))
    .child(button(t, engine, "toggle", tr(compact ? "Expand" : "Collapse")));
  const view = v_flex().w_full().p(compact ? 9 : 14).gap(10).rounded(10).border_1().border_color(t.border)
    .bg(t.popover).text_color(t.foreground).text_size(12.5).child(title);
  if (compact) return view;

  const chosen = decisions.filter(item => item.choice).length;
  const ready = deciding && decisions.length > 0 && chosen === decisions.length;
  const team = withCodexModels(() => roles.map(role => {
    const labels = role.native ? null : agentOptionLabels(role.id, role.options);
    return { ...role, labels, model: agents[role.id].name + " · " + tr(labels?.model.label ?? "Server") };
  }));
  if (config.mode === "review-first") {
    const position = role => role.round ? 0 : role.stage === "lead" ? 1 : 2;
    team.sort((a, b) => position(a) - position(b));
  }
  const start = pages.get(decisions) ?? 0;
  const body = v_flex().id(deciding ? "run-findings-" + start : "run-team").max_h(300).overflow_y_scrollbar().gap(6).pr(6);
  if (deciding) {
    body.child(div().flex_none().font_medium().child(tr(failedTest
      ? "Allow the implementer to fix the failed tests and run them once more?" : "Choose which fixes belong in this PR.")))
      .children(decisions.slice(start, start + perPage).map(item => finding(t, engine, item, team)));
  }
  body.children(team.map(role => agentRow(t, engine, role, !finished && !deciding)));
  const info = failedTest ? tr("Tests failed")
    : deciding ? tr("Disputed findings") + " · " + chosen + "/" + decisions.length : usage(roles);
  return view
    .when(Boolean(config.task), el => el.child(div().flex_none().truncate().tooltip(config.task)
      .text_color(t.muted).child(config.task.replace(/\s+/g, " ").trim())))
    .when(Boolean(config.scope), el => el.child(h_flex().flex_none().gap(8).items_center().text_size(12)
      .child(div().flex_none().font_medium().text_color(t.accent).child(tr("PR scope")))
      .child(div().flex_1().min_w(0).truncate().tooltip(config.scope).child(config.scope.replace(/\s+/g, " ").trim()))))
    .child(tracker(t, engine, step, status))
    .child(body)
    .child(h_flex().flex_none().gap(7).items_center().border_t_1().border_color(t.border).pt(10)
      .child(div().flex_1().min_w(0).truncate().text_color(deciding ? t.foreground : t.muted).child(info))
      .when(deciding && decisions.length > perPage, el => el.child(pageControls(t, engine, start)))
      .when(finished, el => el.child(button(t, engine, "close", tr("Close"))))
      .when(!finished, el => el.child(button(t, engine, "cancel", tr("Cancel"))))
      .when(!finished && (!deciding || paused), el => el.child(button(t, engine,
        paused ? "resume" : "pause", tr(paused ? "Resume" : "Pause"), {
          primary: paused, hint: paused ? undefined : tr("Pause after current requests"),
        })))
      .when(deciding && !ready && !paused, el => el.child(div().flex_none().h(27).px(9).flex().items_center()
        .rounded(6).bg(t.raised).text_size(12).font_medium().text_color(t.dim).child(tr("Continue"))))
      .when(ready && !paused, el => el.child(button(t, engine, "continue", tr("Continue"), { primary: true }))));
}
