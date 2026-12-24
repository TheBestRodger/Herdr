import { checking, closeOverlay, notify } from "herdr";
import { bundledFile, checkLaunchProject, recordContext, uniqueFiles } from "./context-files.js";
import { tr } from "./language.js";
import { PipelineEngine } from "./pipeline-engine.js";
import { createTransport } from "./pipeline-transport.js";
import { PipelineWindow } from "./pipeline-window.js";
import { runView } from "./run-view.js";

// Keep the existing context picker in sync with actual terminal launches.
// Only file references and role settings belong there, never messages or votes.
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
    // Let the editor close before starting async work in the new window.
    // A launch started inside overlay init can stall after writing its payload.
    cx.timer.after(1, tick => this.pump(tick));
    // The display clock must keep ticking during launch, pending Core calls
    // and decisions, without scheduling another request.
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
