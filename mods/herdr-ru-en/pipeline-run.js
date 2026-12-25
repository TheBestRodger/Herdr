import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, hc, notify, run, theme } from "herdr";
import { agentOptionLabels } from "./agent-settings.js";
import { withCodexModels } from "./codex-models.js";
import { bundledFile, checkLaunchProject, recordContext, uniqueFiles } from "./context-files.js";
import { meter, statusMark } from "./infographics.js";
import { tr } from "./language.js";
import { PipelineEngine, elapsedForRole } from "./pipeline-engine.js";
import { PipelineWindow, agents, dragMarker, reviewFocuses, reviewStrategies } from "./pipelines.js";
import { cleanupAgentLaunch, prepareAgentLaunchArgs } from "./projects.js";

// --- Herdr Core transport ---
const invalidResponse = () => new Error(tr("Invalid response from Herdr Core."));
const closedTerminal = () => Object.assign(new Error(tr("Terminal closed. Retry to start a new session.")), { closed: true });

async function core(args) {
  const result = await hc(args);
  if (!result) throw invalidResponse();
  if (result.code !== 0) {
    if (["get", "send", "read"].includes(args[0]) && [3, 11].includes(result.code)) throw closedTerminal();
    const raw = result.stderr?.trim() || result.stdout?.trim();
    let message;
    try { message = JSON.parse(raw).error.message; } catch {}
    const error = new Error(message || raw || tr("Invalid response from Herdr Core."));
    error.code = result.code;
    throw error;
  }
  let value;
  try { value = JSON.parse(result.stdout); } catch {}
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalidResponse();
  return value;
}

function checkCommand(args) {
  let length = 0;
  for (const arg of args) {
    if (typeof arg !== "string" || arg.includes("\0")) throw new Error(tr("Invalid launch parameters."));
    length += arg.length + 3 + (arg.match(/["\\]/g)?.length ?? 0);
    if (length > 32_000) throw new Error(tr("The message is too long to send through Herdr Core."));
  }
}

function turnOf(record) {
  const turn = record.turn ?? 0;
  if (!Number.isSafeInteger(turn) || turn < 0) throw invalidResponse();
  return turn;
}

async function inspect(address, nonce) {
  const record = await core(["get", "--json", "--", address]);
  const report = record.status ?? {};
  const state = typeof report === "string" ? report : report.state;
  const status = record.state === "finished" ? "finished" :
    ["working", "idle", "done", "blocked", "error"].includes(state) ? state : "unknown";
  const info = { status, turn: turnOf(record) };
  const argv = record.foreground?.argv;
  if (nonce && Array.isArray(argv) && argv.some(arg => typeof arg === "string" &&
      arg.startsWith("Herdr: ") && arg.endsWith("Turn key: " + nonce))) info.delivered = true;
  if (Number.isFinite(report.progress) && report.progress >= 0 && report.progress <= 100) info.progress = report.progress;
  if (report.msg || report.kind) info.message = report.msg || report.kind;
  const tokens = report.usage?.total_tokens ?? record.usage?.total_tokens ?? report.tokens ?? record.tokens;
  if (Number.isSafeInteger(tokens) && tokens >= 0) info.tokens = tokens;
  return info;
}

async function send(address, prompt, validate) {
  const { status } = await inspect(address);
  if (status === "finished") throw closedTerminal();
  if (status === "unknown") {
    throw new Error(tr("No agent status. Open the terminal and check that the client supports OSC 7501."));
  }
  if (status !== "idle" && status !== "done") throw new Error(tr("Agent is not ready for a follow-up."));
  const args = ["send", "--json", ...(status === "idle" ? ["--if", "idle"] : []), "--", address, prompt];
  checkCommand(args);
  validate();
  try {
    const result = await core(args);
    if (result.turn == null) throw invalidResponse();
    return { turn: turnOf(result) };
  } catch (error) {
    if (error.closed) throw error;
    error.uncertain = ![7, 9, 10].includes(error.code);
    error.address = address;
    throw error;
  }
}

async function read(address, lines = 1000) {
  const result = await core(["read", "--json", "--lines", String(lines), "--", address]);
  if (typeof result.text !== "string") throw invalidResponse();
  return result.text;
}

export function createTransport({ project, cwd, runId }) {
  const machine = project.machine;
  const pending = new Map();
  async function release(address) {
    if (pending.has(address)) await cleanupAgentLaunch(pending.get(address));
    pending.delete(address);
  }

  async function observe(address, nonce) {
    try {
      const info = await inspect(address, nonce);
      if (info.status === "finished") await release(address);
      else if (info.status !== "unknown") pending.delete(address);
      return info;
    } catch (error) {
      if (error.closed) await release(address);
      throw error;
    }
  }

  async function launch({ id, stage, argv }, prompt, validate) {
    if (typeof runId !== "string" || !/^[a-z0-9_-]+$/i.test(runId) || !/^(lead|review-[1-9]\d?|test)$/.test(stage) ||
        !Array.isArray(argv) || !argv[0] || typeof prompt !== "string" || !prompt || prompt.includes("\0")) {
      throw new Error(tr("Invalid launch parameters."));
    }
    const name = "hr-" + runId.slice(-18).toLowerCase() + "-" + stage;
    const launchArgs = await prepareAgentLaunchArgs(id, argv, prompt, { local: !machine, receipt: runId + "." + stage });
    const hasFile = !machine && launchArgs[5] === "-LaunchFile";
    function launched(record) {
      if (!record.address || typeof record.address !== "string" || record.first_message?.sent === false) {
        throw invalidResponse();
      }
      const turn = turnOf(record);
      if (hasFile) pending.set(record.address, launchArgs);
      return { address: record.address, turn };
    }

    const args = ["run", "--bg", "--json", "--no-parent", "--name", name, "--cwd", cwd,
      ...(machine ? ["--on", machine] : []), "--", ...launchArgs];
    try {
      checkCommand(args);
      validate();
    } catch (error) {
      if (hasFile) await cleanupAgentLaunch(launchArgs);
      throw error;
    }
    try {
      return launched(await core(args));
    } catch (error) {
      const target = machine ? machine + "/" + name : name;
      try {
        const existing = await core(["get", "--json", "--", target]);
        if (existing.name === name) return launched(existing);
      } catch (lookup) {
        if (lookup.closed) {
          if (hasFile) await cleanupAgentLaunch(launchArgs);
          error.closed = true;
          throw error;
        }
      }
      if (hasFile) pending.set(target, launchArgs);
      error.uncertain = true;
      error.address = target;
      throw error;
    }
  }
  return {
    launch, send, inspect: observe, read,
    interrupt: address => core(["interrupt", "--json", "--", address]),
    show: address => run("terminal.peek", { terminal: address }),
  };
}

// --- Live monitor UI ---
const statuses = {
  queued: ["Queued", "muted"], starting: ["Starting", "working"], working: ["Working", "working"],
  blocked: ["Needs you", "blocked"], error: ["Failed", "ansi1"], done: ["Done", "done"],
  skipped: ["Skipped", "muted"], paused: ["Paused", "blocked"], cancelled: ["Cancelled", "muted"],
  waiting: ["Awaiting reply", "muted"], unknown: ["No status", "muted"], delayed: ["Delayed", "blocked"],
};
const phases = {
  implement: "Implementation", review: "Review", assess: "Cross-check", reconsider: "Discussion",
  decide: "Decisions", fix: "Fixes", test: "Tests",
};
const verdicts = {
  fix: ["Fix", "accent"], extra: ["Optional", "muted"], out: ["Outside this PR", "muted"],
  reject: ["Not reproduced", "ansi1"], unsure: ["Insufficient evidence", "blocked"],
};
const perPage = 4;
const pages = new WeakMap();

function duration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000)), hours = Math.floor(seconds / 3600);
  const two = n => String(n).padStart(2, "0");
  return (hours ? hours + ":" : "") + two(Math.floor(seconds / 60) % 60) + ":" + two(seconds % 60);
}

function usage(roles, short = false) {
  const sent = roles.filter(role => role.inputChars > 0 || Number.isFinite(role.tokens));
  if (!sent.length) return "";
  const actual = sent.every(role => Number.isFinite(role.tokens));
  const total = sent.reduce((sum, role) => sum + (actual ? role.tokens : role.inputChars), 0);
  const count = String(actual ? total : Math.ceil(total / 3)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (actual ? tr("Tokens") + " " : tr(short ? "Input tokens" : "Estimated input tokens") + " ≈ ") + count;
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

function displayStatus(role, now) {
  const { status, clientStatus, observedAt, startedAt } = role;
  if (status !== "working" && status !== "starting") return status;
  if (now - (observedAt ?? startedAt) >= 15000) return "delayed";
  if (status === "starting") return "starting";
  if (clientStatus === "unknown") return "unknown";
  return clientStatus === "working" ? "working" : "waiting";
}

function badge(t, status, progress) {
  const [label, tone] = statuses[status];
  const percent = status === "working" && Number.isFinite(progress) ? " · " + Math.round(Math.max(0, Math.min(100, progress))) + "%" : "";
  return h_flex().flex_none().items_center().gap(5).h(21).px(7).rounded(6)
    .bg(t[tone] + "1A").text_color(t[tone]).text_size(11.5).font_medium()
    .child(status === "working" ? statusMark(t, "working") : div().size(6).rounded(3).bg(t[tone]))
    .child(tr(label) + percent);
}

function tracker(t, { config, roles, visited }, phase, status) {
  const steps = [];
  if (config.mode === "implement-first") steps.push("implement");
  steps.push("review");
  if (config.mode === "review-only") {
    steps.push("assess", "reconsider", "decide");
  } else if (config.reviewStrategy === "consensus") {
    const comparison = visited?.has("assess") && !visited.has("reconsider") ? "assess" : "reconsider";
    steps.push(["assess", "reconsider", "decide"].includes(phase) ? phase : comparison);
  }
  if (config.mode !== "review-only") steps.push("fix");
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
        .tooltip((skipped ? tr("Skipped") + " · " : "") + tr(phases[step]))
        .child((past ? "✓ " : skipped ? "— " : "") + tr(phases[step])));
  }));
}

function reviewerActivity(t, engine, role) {
  const { stage, updates = [], review, status, batch, clientStatus, acknowledged } = role;
  const expanded = engine.expandedReviewer === stage;
  const latest = updates.at(-1);
  const active = status === "working";
  const pending = role.delivered ? "Sent to client. Awaiting confirmation." : "Sent to Core. Awaiting confirmation.";
  const deliveryLabel = {
    sent: pending,
    working: acknowledged ? "Task acknowledged" : role.delivered ? pending : "Client is active. Awaiting confirmation.",
    unknown: acknowledged ? "Task acknowledged. No client status."
      : role.delivered ? "Sent to client. No status. Check the terminal." : "No client status. Check the terminal.",
    idle: "Client is idle. No matching reply yet.",
    done: "Checking the reply…",
  }[clientStatus];
  const current = active && acknowledged && latest && role.display !== "delayed";
  const task = engine.phase === "review" ? tr("Independent review")
    : [tr(phases[engine.phase] ?? "Findings"), role.findingIds?.join(", ")].filter(Boolean).join(" · ");
  const detail = role.display === "delayed" ? tr(status === "starting"
      ? "No launch confirmation yet." : "No recent update from Core.")
    : status === "starting" ? tr(role.address ? "Sending the next request…" : "Opening a terminal in Core…")
    : active && deliveryLabel ? tr(deliveryLabel)
    : status === "done" && ["assess", "reconsider"].includes(engine.phase) ? tr("Votes received")
    : review ? tr("Findings") + " · " + review.findings.length : task;
  const line = [batch, detail].filter(Boolean).join(" · ");
  return v_flex().flex_none().pl(12).gap(4)
    .child(h_flex().gap(6).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(11.5)
        .text_color(role.display === "delayed" ? t.blocked : current && clientStatus === "working" ? t.done : t.muted)
        .tooltip(line).child(line))
      .child(button(t, engine, "activity", tr(expanded ? "Hide details" : "Review activity"), { key: stage })))
    .when(Boolean(current && !expanded), el => el.child(h_flex().items_start().gap(7)
      .child(div().flex_none().text_size(11.5).text_color(t.muted).child(duration(latest.elapsed)))
      .child(div().flex_1().min_w(0).text_size(12).child(latest.message))))
    .when(expanded, el => el
      .when(engine.endedAt == null && engine.phase !== "decide", box => box
        .child(div().text_size(11.5).text_color(t.accent).child(task))
        .child(div().text_size(12).child(engine.config.task)))
      .children(updates.map(update => v_flex().flex_none().gap(2).pt(4)
        .child(div().text_size(11).text_color(t.muted).child(duration(update.elapsed) + " · " + tr(phases[update.phase])))
        .child(div().text_size(12).child(update.message))))
      .when(Boolean(review), box => box
        .child(div().text_size(12).font_medium().text_color(t.accent).child(tr("Independent review")))
        .when(Boolean(review.summary), row => row.child(div().text_size(12).child(review.summary)))
        .when(!review.findings.length, row => row.child(div().text_size(12).child(tr("No findings"))))
        .children(review.findings.map(item => v_flex().flex_none().gap(2).pt(4)
          .child(div().font_medium().child(item.title))
          .child(div().text_size(11.5).text_color(t.accent).child(item.location))
          .child(div().text_size(12).child(item.reason))))));
}

function agentRow(t, engine, role, canRetry, narrow) {
  const { stage, status, display, round, address, message, elapsedMs, labels, model } = role;
  const name = tr(role.role) + (round ? " " + round : "");
  const focus = reviewFocuses.find(item => item.id === role.focus);
  const settings = role.native ? tr("Server launcher controls model and permissions")
    : [tr(labels.effort.label), tr(labels.permission.label)].join(" · ");
  const detail = usage([role], narrow || engine.reviewOnly) || (role.native || focus ? settings : tr("Reasoning") + " · " + tr(labels.effort.label));
  const showTerminalLabel = engine.reviewOnly && !narrow && status !== "error";
  const attention = status === "error" || status === "blocked" || display === "delayed";
  const color = t[statuses[display][1]];
  const time = elapsedMs || role.startedAt != null ? duration(elapsedMs ?? 0) : "—";
  const modelText = div().truncate().font_medium().text_size(12.5).tooltip(model + " · " + settings).child(model);
  const detailText = div().truncate().text_ellipsis_middle().text_size(11.5).text_color(t.muted).tooltip(detail).child(detail);
  return v_flex().flex_none().px(9).py(7).gap(5).rounded(7).border_1().bg(t.raised)
    .border_color(attention ? color : t.border)
    .child(h_flex().items_center().gap(narrow ? 6 : 9)
      .child(div().w(3).h(33).rounded(2).flex_none().bg(color))
      .child(v_flex().gap(2).when(narrow, el => el.flex_1().min_w(0)).when(!narrow, el => el.w(116).flex_none())
        .child(div().truncate().font_medium().text_size(12.5).tooltip(name).child(name))
        .child(div().truncate().text_size(11.5).text_color(t.muted).tooltip(tr(focus?.label ?? labels?.permission.label ?? "Server"))
          .child(tr(focus?.label ?? labels?.permission.label ?? "Server"))))
      .when(!narrow, el => el.child(v_flex().flex_1().min_w(0).gap(2).child(modelText).child(detailText)))
      .child(badge(t, display, role.progress))
      .child(div().w(59).flex_none().text_right().font_family("Cascadia Mono").text_size(12)
        .text_color(display === "working" ? t.foreground : t.muted).child(time))
      .when(canRetry && status === "error", el => el.child(button(t, engine, "retry", tr("Retry"), {
        key: stage, hint: tr("Retry") + " · " + name,
      })))
      .child(address ? button(t, engine, "show", showTerminalLabel ? tr("Terminal") + " ↗" : "↗", {
        key: stage, hint: [tr("Terminal"), name, address].join(" · "),
      }).when(!showTerminalLabel, el => el.w(28)) : div().w(28).flex_none()))
    .when(narrow, el => el.child(h_flex().pl(9).gap(6).items_center()
      .child(modelText.flex_1().min_w(0)).child(detailText.flex_1().min_w(0).text_right())))
    .when(display === "working" && Number.isFinite(role.progress), el =>
      el.child(meter(t, { value: role.progress, height: 4, color })))
    .when(Boolean(message), el => el.child(div().pl(12).text_size(11.5).text_color(attention ? color : t.muted)
      .when(!attention, line => line.truncate().tooltip(message)).child(message)))
    .when(engine.reviewOnly, el => el.child(reviewerActivity(t, engine, role)));
}

function finding(t, engine, { id, title, location, reason, votes = [], assessment = [], verdict, choice }, team) {
  const option = (action, label) => button(t, engine, action, tr(label), {
    key: id, selected: choice === action, hint: tr(label) + " · " + id,
  });
  const test = id === "T1";
  const deciding = engine.phase === "decide";
  const result = choice ? (choice === "accept" ? "Included by you" : "Skipped by you")
    : verdict === "fix" ? "Confirmed" : verdicts[verdict]?.[0];
  const ballot = (rows, label) => v_flex().flex_none().gap(4)
    .when(engine.reviewOnly, box => box.child(div().font_medium().text_size(11.5).text_color(t.accent).child(tr(label))))
    .children(rows.map(({ round, verdict, reason }) => {
      const [label, tone] = verdicts[verdict];
      const model = team.find(role => role.round === round)?.model;
      const reviewer = [tr("Reviewer") + " " + round, model].filter(Boolean).join(" · ");
      return v_flex().flex_none().gap(3).pt(6).border_t_1().border_color(t.border)
        .child(h_flex().gap(6).items_center().text_size(11.5).font_medium()
          .child(div().flex_1().min_w(0).truncate().tooltip(reviewer).child(reviewer))
          .child(div().flex_none().px(6).py(2).rounded(5).bg(t[tone] + "1A").text_color(t[tone])
            .child(tr(engine.reviewOnly && verdict === "fix" ? "Include" : label))))
        .child(div().text_size(12).text_color(t.muted).child(reason));
    }));
  return v_flex().flex_none().p(10).gap(6).rounded(8).border_1().bg(t.raised)
    .border_color(deciding && !choice ? t.blocked + "80" : t.border)
    .when(Boolean(!deciding && result), el => el.child(div().font_medium().text_size(11.5).text_color(t.accent).child(tr(result))))
    .child(div().text_size(13).font_semibold().child(test ? title : id + " · " + title))
    .when(Boolean(location), el => el.child(div().text_size(11.5).truncate().tooltip(location).text_color(t.accent).child(location)))
    .child(div().text_size(12).text_color(t.foreground).child(reason))
    .when(assessment.length > 0, el => el.child(ballot(assessment, "Cross-check")))
    .when(votes.length > 0, el => el.child(ballot(votes, "Discussion")))
    .when(deciding, el => el.child(h_flex().items_center().flex_wrap().gap(6)
      .child(option("accept", test ? "Fix and retest" : engine.reviewOnly ? "Include" : "Accept"))
      .child(option("skip", test ? "Stop run" : "Skip"))));
}

function pageControls(t, engine, start, decisions) {
  const range = n => (n + 1) + "–" + Math.min(n + perPage, decisions.length) + "/" + decisions.length;
  const arrow = (text, next) => button(t, engine, "page", text, {
    key: String(next), hint: tr(engine.phase === "decide" ? "Disputed findings" : "Findings") + " · " + range(next),
    onClick: (_event, cx) => { pages.set(decisions, next); cx.notify(); },
  });
  return h_flex().items_center().gap(6)
    .when(start > 0, el => el.child(arrow("←", start - perPage)))
    .child(div().text_size(11.5).text_color(t.muted).child(range(start)))
    .when(start + perPage < decisions.length, el => el.child(arrow("→", start + perPage)));
}

export function runView(engine, cx, { width, height } = {}) {
  const t = theme(), { config, roles, compact, paused, phase, decisions } = engine;
  const sized = !compact && height > 0;
  const narrow = width < 580;
  const tight = narrow || (sized && height < 420);
  const gap = tight ? 7 : 10;
  const finished = phase === "complete" || phase === "cancelled";
  const deciding = phase === "decide";
  const failedTest = deciding && decisions[0]?.id === "T1";
  const step = failedTest ? "test" : phase;
  const { reviewOnly } = engine;
  const complete = reviewOnly && phase === "complete";
  const now = engine.endedAt ?? engine.now?.() ?? Date.now();
  const states = roles.map(role => displayStatus(role, now));
  const working = states.filter(state => state === "working").length;
  const status = finished ? (phase === "complete" ? "done" : "cancelled")
    : paused ? "paused" : roles.some(role => role.status === "error") ? "error"
    : deciding || roles.some(role => role.status === "blocked") ? "blocked"
    : states.includes("delayed") ? "delayed" : working ? "working" : states.includes("starting") ? "starting"
    : states.includes("unknown") ? "unknown" : "waiting";
  const strategy = reviewStrategies.find(item => item.id === config.reviewStrategy);
  const subtitle = compact && phases[step] ? phases[step] : reviewOnly ? "Review only" : strategy?.label;
  const { machine, target, folder } = config.project;
  const path = [machine ?? target, folder].filter(Boolean).join(" · ");
  const title = h_flex().flex_none().gap(gap).items_center().cursor_grab()
    .child(dragMarker())
    .child(div().flex_1().min_w(0).truncate().text_ellipsis_middle().text_size(14).font_semibold()
      .cursor_grab().tooltip(path + " · " + tr("Drag to move")).child(path))
    .when((!narrow || compact) && Boolean(subtitle), el => el.child(div().flex_none().cursor_grab().text_color(t.muted).child(tr(subtitle))))
    .child(badge(t, status))
    .child(div().flex_none().font_family("Cascadia Mono").font_medium().child(duration(now - engine.startedAt)))
    .child(button(t, engine, "toggle", tr(compact ? "Expand" : "Collapse")));
  const view = v_flex().w_full().when(sized, el => el.h_full().min_h(0))
    .p(compact || tight ? 9 : 14).gap(gap).rounded(10).border_1().border_color(t.border)
    .bg(t.popover).text_color(t.foreground).text_size(12.5).child(title);
  if (compact) return view;

  const chosen = decisions.filter(item => item.choice).length;
  const ready = deciding && decisions.length > 0 && chosen === decisions.length;
  const team = withCodexModels(() => roles.map((role, index) => {
    const labels = role.native ? null : agentOptionLabels(role.id, role.options);
    return { ...role, labels, display: states[index], elapsedMs: elapsedForRole(role, now),
      model: agents[role.id].name + " · " + tr(labels?.model.label ?? "Server") };
  }));
  if (config.mode === "review-first") {
    const position = role => role.round ? 0 : role.stage === "lead" ? 1 : 2;
    team.sort((a, b) => position(a) - position(b));
  }
  const rows = deciding ? decisions : complete ? (engine.showExcluded ? engine.excluded : engine.included) : engine.report ?? [];
  const voting = reviewOnly && ["assess", "reconsider"].includes(phase);
  const votesFirst = voting && engine.votesFirst && status !== "error" && status !== "blocked";
  const start = pages.get(rows) ?? 0;
  const body = v_flex().id("run-body-" + phase + "-" + start + (engine.showExcluded ? "-excluded" : votesFirst ? "-votes" : ""))
    .when(sized, el => el.flex_1().min_h(0)).when(!sized, el => el.max_h(300))
    .overflow_y_scrollbar().gap(6).pr(6);
  const reviewers = team.map(role => agentRow(t, engine, role, !finished && !deciding, narrow));
  if (deciding) {
    body.child(div().flex_none().font_medium().child(tr(failedTest
      ? "Allow the implementer to fix the failed tests and run them once more?"
      : reviewOnly ? "Choose which findings to include in the report." : "Choose which fixes belong in this PR.")));
  } else if (complete) {
    body.child(h_flex().flex_none().items_center().gap(6).flex_wrap()
      .child(div().font_semibold().child(tr(engine.showExcluded ? "Excluded" : "Review report") + " · " + rows.length))
      .when(engine.excluded.length > 0, el => el.child(button(t, engine, "excluded",
        engine.showExcluded ? tr("Review report") : tr("Excluded") + " · " + engine.excluded.length)))
      .when(!engine.showExcluded && rows.length > 0, el =>
        el.child(button(t, engine, "copy", tr(engine.copied ? "Copied" : "Copy report")))));
    if (!rows.length) body.child(div().text_color(t.done).child(tr(engine.report.length ? "No findings included" : "No findings")));
  } else {
    if (!votesFirst) body.children(reviewers);
    if (rows.length) body.child(div().flex_none().font_medium().child(tr("Findings") + " · " + rows.length));
  }
  body.children(rows.slice(start, start + perPage).map(item => finding(t, engine, item, team)));
  if (deciding || complete || votesFirst) body.children(reviewers);
  const info = failedTest ? tr("Tests failed")
    : deciding ? tr("Disputed findings") + " · " + chosen + "/" + decisions.length : usage(roles);
  const paged = rows.length > perPage;
  const content = v_flex().id("run-content").gap(gap).when(sized, el => el.flex_1().min_h(0))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .when(Boolean(config.task), el => el.child(div().flex_none().truncate().tooltip(config.task)
      .text_color(t.muted).child(config.task.replace(/\s+/g, " ").trim())))
    .when(Boolean(config.scope), el => el.child(h_flex().flex_none().gap(8).items_center().text_size(12)
      .child(div().flex_none().font_medium().text_color(t.accent).child(tr("PR scope")))
      .child(div().flex_1().min_w(0).truncate().tooltip(config.scope).child(config.scope.replace(/\s+/g, " ").trim()))))
    .child(tracker(t, engine, step, status))
    .when(reviewOnly && !finished && !deciding, el => el.child(h_flex().flex_none().items_center().gap(10)
      .child(div().flex_none().font_medium().text_size(12).text_color(working ? t.working : t.muted)
        .child(tr("Working") + " · " + working + "/" + roles.length))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted)
        .child(tr(voting ? "Votes received" : "Reviews received") + " · " + states.filter(state => state === "done").length + "/" + roles.length))
      .when(voting && status !== "error" && status !== "blocked", bar => bar.child(button(t, engine, "votes",
        votesFirst ? tr("Reviewers") : tr("Findings") + " · " + rows.length)))))
    .child(body)
    .when(deciding && decisions.length > 1, el => el.child(
      meter(t, { value: 100 * chosen / decisions.length, height: 4, color: ready ? t.done : t.accent })))
    .child(h_flex().flex_none().gap(7).items_center().border_t_1().border_color(t.border).pt(gap)
      .child(div().flex_1().min_w(0).truncate().text_ellipsis_middle().text_color(deciding ? t.foreground : t.muted)
        .when(Boolean(info), el => el.tooltip(info)).child(narrow && paged && deciding ? chosen + "/" + decisions.length : info))
      .when(paged, el => el.child(pageControls(t, engine, start, rows)))
      .when(finished, el => el.child(button(t, engine, "close", tr("Close"))))
      .when(!finished, el => el.child(button(t, engine, "cancel", tr("Cancel"))))
      .when(!finished && (!deciding || paused), el => el.child(button(t, engine,
        paused ? "resume" : "pause", tr(paused ? "Resume" : "Pause"), {
          primary: paused, hint: paused ? undefined : tr("Pause after current requests"),
        })))
      .when(deciding && !ready && !paused, el => el.child(div().flex_none().h(27).px(9).flex().items_center()
        .rounded(6).bg(t.raised).text_size(12).font_medium().text_color(t.dim).child(tr(reviewOnly ? "Finish" : "Continue"))))
      .when(ready && !paused, el => el.child(button(t, engine, "continue", tr(reviewOnly ? "Finish" : "Continue"), { primary: true }))));
  return view.child(content);
}

// --- Overlay controller ---
function markContext({ config, roles }, id) {
  const rows = roles.filter(role => role.id === id && role.address).map(row => ({
    role: row.role, stage: row.stage, ...(row.round ? { round: row.round, focus: row.focus } : {}),
    ...(!row.native ? { model: row.options.model, effort: row.options.effort } : {}),
    files: uniqueFiles([...row.skills.map(bundledFile), ...(config.selection[id] ?? [])]),
  }));
  recordContext(config.project, id, rows, config.runId);
}

export default class PipelineRun {
  init({ config, overlay }, cx) {
    this.overlay = overlay;
    this.frame = new PipelineWindow("monitor", config.mode === "review-only" ? 640 : undefined);
    this.engine = new PipelineEngine(config, createTransport(config), {
      validate: () => checkLaunchProject(config.project, config.project.space),
      onLaunch: role => markContext(this.engine, role.id),
    });
    this.engine.action = (name, key, cx) => this.action(name, key, cx);
    if (checking()) return;
    cx.timer.after(1, tick => this.pump(tick));
    cx.timer.every(1000, tick => {
      if (!this.closed && this.engine.endedAt == null) tick.notify();
    });
    cx.timer.every(2000, tick => this.pump(tick));
  }

  pump(cx) {
    const engine = this.engine;
    if (this.closed || engine.busy || engine.endedAt != null || engine.phase === "decide") return;
    cx.spawn(async task => {
      if (this.closed) return;
      try {
        await engine.tick();
      } catch (error) {
        engine.paused = true;
        notify({ title: tr("Orchestration"), body: String(error), level: "error" });
      }
      if (!this.closed) task.notify();
    });
  }

  action(name, key, cx) {
    const engine = this.engine;
    if (this.closed) return;
    if (name === "close" && engine.endedAt != null) return closeOverlay(this.overlay);
    if (name === "toggle") engine.compact = !engine.compact;
    if (name === "activity") engine.expandedReviewer = engine.expandedReviewer === key ? null : key;
    if (name === "votes") engine.votesFirst = !engine.votesFirst;
    if (name === "excluded") engine.showExcluded = !engine.showExcluded;
    if (name === "copy" && engine.included?.length) {
      cx.write_to_clipboard(engine.included.map(row =>
        row.id + " · " + row.title + "\n" + row.location + "\n" + row.reason).join("\n\n"));
      engine.copied = true;
    }
    if (name === "show") {
      const address = engine.roles.find(role => role.stage === key)?.address;
      if (address) engine.transport.show(address);
    }
    if (engine.endedAt == null) {
      if (name === "cancel") {
        const stopped = engine.cancel();
        cx.spawn(async task => { await stopped; if (!this.closed) task.notify(); });
      }
      if (name === "pause" || name === "resume") engine.paused = name === "pause";
      if (name === "retry") engine.retry(key);
      if (["accept", "skip", "continue"].includes(name)) engine.decide(name, key);
      if (["retry", "resume", "continue"].includes(name)) this.pump(cx);
    }
    cx.notify();
  }

  render(cx) {
    return this.frame.render(size => runView(this.engine, cx, size), this.engine.compact);
  }

  close() {
    this.closed = true;
    if (this.engine.endedAt == null) this.engine.finish("cancelled");
  }
}
