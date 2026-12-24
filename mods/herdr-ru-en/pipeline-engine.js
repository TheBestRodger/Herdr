import { tally } from "./consensus-rules.js";
import { managedPrompt, parseProgress, parseResult } from "./pipeline-protocol.js";
import { tr } from "./language.js";

const active = role => ["starting", "working", "blocked"].includes(role.status);
const MAX_ACTIVE = 3;
const RESPONSE_TIMEOUT = 30 * 60 * 1000;
const PERSISTENT_TIMEOUT = 24 * 60 * 60 * 1000;

// elapsedMs holds finished intervals. Count the open interval even while a
// launch or terminal read is pending, independently of the response timeout.
export function elapsedForRole(role, now) {
  const live = active(role) && role.startedAt != null ? Math.max(0, now - role.startedAt) : 0;
  return (role.elapsedMs ?? 0) + live;
}

function stopInterval(role, status, now) {
  role.elapsedMs = elapsedForRole(role, now);
  role.status = status;
}

// Bound each follow-up independently of the size of the full review.
function batches(findings, votes = []) {
  const result = [];
  let batch, length = 0;
  for (const finding of findings) {
    const reasons = votes.filter(vote => vote.id === finding.id);
    const cost = JSON.stringify([finding, reasons]).length;
    if (!batch || batch.findings.length >= 8 || length + cost > 8500) {
      batch = { findings: [], votes: [] };
      result.push(batch);
      length = 0;
    }
    batch.findings.push(finding);
    batch.votes.push(...reasons);
    length += cost;
  }
  return result;
}

function uniqueFindings(results) {
  const seen = new Set(), findings = [];
  for (const { findings: rows } of results) {
    for (const row of rows) {
      const key = JSON.stringify([row.location.trim(), row.title.trim(), row.reason.trim()]);
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({ ...row, id: "F" + (findings.length + 1) });
    }
  }
  return findings;
}

// Each phase is a barrier. A role gets one terminal and may receive several
// turns. Only a response for the current turn can complete its job.
export class PipelineEngine {
  constructor(config, transport, { validate = () => {}, onLaunch = () => {}, now = Date.now } = {}) {
    this.config = config;
    this.transport = transport;
    this.validate = validate;
    this.onLaunch = onLaunch;
    this.now = now;
    this.startedAt = now();
    this.roles = config.roles.map(row => ({ ...row, status: "queued", inputChars: 0, elapsedMs: 0 }));
    this.lead = this.roles.find(row => row.stage === "lead");
    this.reviewers = this.roles.filter(row => row.round);
    this.tester = this.roles.find(row => row.stage === "test");
    this.serial = 0;
    this.visited = new Set();
    this.cursor = 0;
    this.decisions = [];
    this.approved = [];
    this.reviewOnly = config.mode === "review-only";
    this.report = [];
    this.compact = this.paused = false;
    if (config.mode === "implement-first") this.begin("implement", [this.lead]);
    else this.review();
  }

  begin(phase, roles, payloads = [{}]) {
    this.phase = phase;
    this.visited.add(phase);
    this.jobs = roles.map(role => {
      Object.assign(role, { status: "queued", message: "", progress: null, batch: "", findingIds: [] });
      return { role, payloads, results: [] };
    });
  }

  review() {
    const sequential = this.config.reviewStrategy === "sequential";
    const group = sequential ? [this.reviewers[this.cursor++]] : this.reviewers;
    this.begin("review", group, [this.summary ? { summary: this.summary } : {}]);
  }

  afterFix() {
    if (this.config.reviewStrategy === "sequential" && this.cursor < this.reviewers.length) this.review();
    else if (this.tester) this.begin("test", [this.tester], [{ summary: this.summary }]);
    else this.finish("complete");
  }

  afterReview(findings) {
    if (this.reviewOnly) {
      const included = new Set(findings.map(row => row.id));
      this.included = this.report.filter(row => included.has(row.id));
      this.excluded = this.report.filter(row => !included.has(row.id));
      return this.finish("complete");
    }
    if (findings.length) this.begin("fix", [this.lead], batches(findings));
    else this.afterFix();
  }

  adjudicate() {
    const ballots = this.jobs.map(({ role, results }) => "R" + role.round + ":" +
      results.flatMap(result => result.votes.map(vote => vote.id + "=" + vote.verdict)).join(","));
    const verdicts = tally(this.reviewers.length, this.pending.map(item => item.id).join(","), ...ballots);
    const votes = this.jobs.flatMap(({ role, results }) =>
      results.flatMap(result => result.votes.map(vote => ({ ...vote, round: role.round }))));
    for (const row of this.report) {
      if (verdicts[row.id]) row.verdict = verdicts[row.id];
    }
    this.approved.push(...this.pending.filter(item => verdicts[item.id] === "fix"));
    this.pending = this.pending.filter(item => ["disputed", "incomplete"].includes(verdicts[item.id]));
    if (!this.pending.length) return this.afterReview(this.approved);
    if (this.phase === "assess") {
      this.begin("reconsider", this.reviewers, batches(this.pending, votes));
      return;
    }
    this.phase = "decide";
    this.visited.add("decide");
    this.compact = false;
    this.decisions = this.pending.map(item => this.reviewOnly
      ? this.report.find(row => row.id === item.id)
      : { ...item, votes: votes.filter(vote => vote.id === item.id) });
  }

  advance() {
    const results = this.jobs.flatMap(job => job.results);
    switch (this.phase) {
      case "implement":
        this.summary = results[0].summary;
        return this.review();
      case "review": {
        const findings = uniqueFindings(results);
        if (this.config.reviewStrategy !== "consensus" || !findings.length) return this.afterReview(findings);
        // Keep the live report separate from the anonymized handoff to reviewers.
        if (this.reviewOnly) this.report = findings.map(row => ({ ...row, assessment: [], votes: [] }));
        this.pending = findings;
        return this.begin("assess", this.reviewers, batches(findings));
      }
      case "assess":
      case "reconsider":
        return this.adjudicate();
      case "fix":
        this.summary = results.map(row => row.summary).join("\n").slice(-2400);
        return this.afterFix();
      case "test":
        if (results[0].passed) return this.finish("complete");
        // A failing check is never green. Ask before widening an agreed scope.
        this.tester.status = "error";
        this.tester.message = results[0].summary;
        if (this.testRepair) {
          this.jobs[0].results = [];
          this.jobs[0].payloads = [{ rerun: true }];
          this.jobs[0].recovery = "resend";
          return;
        }
        this.phase = "decide";
        this.visited.add("decide");
        this.compact = false;
        this.decisions = [{ id: "T1", title: tr("Tests failed"), location: "", reason: results[0].summary }];
    }
  }

  decide(name, key) {
    if (this.phase !== "decide") return;
    const row = this.decisions.find(item => item.id === key);
    if (row && ["skip", "accept"].includes(name)) row.choice = name;
    if (name !== "continue" || this.paused || this.decisions.some(item => !item.choice)) return;
    const [first] = this.decisions;
    if (first.id === "T1") {
      if (first.choice === "skip") return this.finish("cancelled");
      this.testRepair = true;
      this.tester.status = "queued";
      this.tester.message = "";
      this.begin("fix", [this.lead], [{ testFailure: first.reason }]);
    } else {
      const chosen = new Set(this.decisions.filter(item => item.choice === "accept").map(item => item.id));
      this.afterReview(this.approved.concat(this.pending.filter(item => chosen.has(item.id))));
    }
    this.decisions = [];
  }

  finish(phase) {
    this.phase = phase;
    this.endedAt = this.now();
    this.paused = false;
    for (const role of this.roles) {
      if (role.status === "queued" || active(role)) stopInterval(role, "skipped", this.endedAt);
    }
  }

  async interrupt(role) {
    try {
      const state = await this.transport.inspect(role.address);
      if (state.status === "working") await this.transport.interrupt(role.address);
    } catch (error) {
      role.message = String(error);
    }
  }

  async cancel() {
    if (this.endedAt != null) return;
    const running = this.jobs.filter(({ role, recovery }) => role.address &&
      (role.status === "working" || role.status === "blocked" || (role.status === "error" && recovery === "watch")));
    this.finish("cancelled");
    await Promise.all(running.map(job => this.interrupt(job.role)));
  }

  fail(job, error) {
    const { role } = job;
    stopInterval(role, "error", this.now());
    role.message = error.message || (error.closed ? tr("Terminal closed. Retry to start a new session.") : String(error));
    if (error.closed) {
      role.address = null;
      job.recovery = "resend";
    }
  }

  retry(stage) {
    const job = this.jobs.find(job => job.role.stage === stage);
    if (!job || job.role.status !== "error" || this.endedAt != null || this.phase === "decide") return;
    // On ambiguous delivery, timeouts and read failures resume observation.
    // Only explicit user retry after a confirmed failure can start another turn.
    const { role } = job;
    role.message = "";
    if (job.recovery === "watch" && role.address) {
      job.sentAt = role.startedAt = this.now();
      role.clientStatus = role.observedAt = null;
      job.settledAt = null;
      role.status = "working";
    } else {
      job.retry = true;
      role.status = "queued";
    }
  }

  async dispatch(job) {
    const { role, payloads, results } = job;
    role.status = "starting";
    role.message = "";
    role.progress = null;
    role.clientStatus = role.observedAt = null;
    role.acknowledged = false;
    role.delivered = false;
    role.batch = payloads.length > 1 ? (results.length + 1) + "/" + payloads.length : "";
    job.nonce = this.config.runId + "-" + (++this.serial);
    job.updatedAt = null;
    job.messages = new Set();
    job.settledAt = null;
    job.sentAt = role.startedAt = this.now();
    const validate = () => {
      if (this.paused || this.endedAt != null) throw Error(tr("Pipeline paused"));
      this.validate();
    };
    try {
      validate();
      const initial = !role.address;
      const payload = { ...payloads[results.length], initial, retry: Boolean(job.retry) };
      if (this.reviewOnly) role.findingIds = payload.findings?.map(item => item.id) ?? [];
      if (this.phase === "test" && this.requiredChecks) payload.requiredChecks = this.requiredChecks;
      const prompt = managedPrompt(this.config, role, this.phase, payload, job.nonce);
      const reply = initial ? await this.transport.launch(role, prompt, validate)
        : await this.transport.send(role.address, prompt, validate);
      if (initial) role.address = reply.address;
      if (this.endedAt != null) return this.interrupt(role);
      job.turn = reply.turn;
      job.retry = false;
      role.inputChars += prompt.length;
      role.status = "working";
      role.observedAt = this.now();
      role.clientStatus = "sent";
      role.delivered = !initial;
      if (initial) this.onLaunch(role);
    } catch (error) {
      if (this.endedAt != null) return;
      if (error.address) role.address = error.address;
      if (this.paused && !error.uncertain && !error.closed && role.status === "starting") {
        return stopInterval(role, "queued", this.now());
      }
      job.recovery = error.uncertain || role.status === "working" ? "watch" : "resend";
      this.fail(job, error);
    }
  }

  recordProgress(job, text) {
    if (!this.reviewOnly) return;
    const { role, messages, nonce } = job;
    for (const message of parseProgress(text, nonce)) {
      if (messages.has(message) || messages.size >= 100) continue;
      messages.add(message);
      role.updates ??= [];
      role.updates.push({ phase: this.phase, elapsed: this.now() - this.startedAt, message });
      if (role.updates.length > 30) role.updates.shift();
    }
    if (messages.size) role.acknowledged = true;
  }

  recordReview(role, result) {
    if (result.findings) role.review = result;
    if (!result.votes) return;
    const key = this.phase === "assess" ? "assessment" : "votes";
    for (const vote of result.votes) {
      const row = this.report.find(item => item.id === vote.id);
      row[key].push({ ...vote, round: role.round });
      row[key].sort((a, b) => a.round - b.round);
    }
  }

  async poll(job) {
    const { role } = job;
    job.recovery = "watch";
    try {
      const state = await this.transport.inspect(role.address, this.reviewOnly ? job.nonce : undefined);
      if (this.endedAt != null) return;
      role.observedAt = this.now();
      role.progress = state.progress;
      role.tokens = state.tokens ?? role.tokens;
      role.message = state.message || "";
      if (state.delivered) role.delivered = true;
      role.clientStatus = state.status;
      if (state.status === "finished") {
        return this.fail(job, { closed: true });
      }
      if (state.status === "blocked") {
        role.status = "blocked";
        job.settledAt = null;
        // Waiting for a person to act is outside the agent's response budget.
        job.sentAt = this.now();
        return;
      }
      if (state.status === "error") {
        job.recovery = "resend";
        throw Error(state.message || tr("The agent stopped with an error."));
      }
      role.status = "working";
      const elapsed = this.now() - job.sentAt;
      const timeout = role.id === "codex" && role.options?.effort === "persistent" ? PERSISTENT_TIMEOUT : RESPONSE_TIMEOUT;
      if (elapsed > timeout) throw Error(tr("Timed out. Retry to check the same terminal."));
      if (state.status === "working") {
        job.settledAt = null;
        if (this.reviewOnly && (job.updatedAt == null || this.now() - job.updatedAt >= 4000)) {
          job.updatedAt = this.now();
          // A transient failure of the optional preview must not fail the turn.
          try {
            const text = await this.transport.read(role.address, 40);
            if (this.endedAt == null) this.recordProgress(job, text);
          } catch (error) {
            if (error.closed) throw error;
          }
        }
        return;
      }
      // Some CLIs do not report status. A complete matching frame is still required.
      if (state.status === "unknown" && elapsed < 5000) return;
      job.settledAt ??= this.now();
      const text = await this.transport.read(role.address);
      if (this.endedAt != null) return;
      this.recordProgress(job, text);
      job.recovery = "resend";
      const result = parseResult(text, this.phase, job.nonce);
      if (!result) {
        if (state.status === "unknown") return;
        const grace = state.turn > job.turn ? 5000 : 45000;
        if (this.now() - job.settledAt < grace) return;
        throw Error(tr("No matching response. Inspect the terminal before retrying."));
      }
      // Remember the required set even when a check is blocked. A retry or a
      // new tester terminal must account for it before the run can go green.
      if (result.checkNames) {
        const reported = new Set(result.checkNames);
        const missing = this.requiredChecks?.find(name => !reported.has(name));
        if (missing) throw Error(tr("Missing required check") + " · " + missing);
        this.requiredChecks = result.checkNames;
      }
      if (result.blocked) throw Error(result.blocked);
      if (result.votes) {
        const expected = job.payloads[job.results.length].findings;
        if (result.votes.length !== expected.length || expected.some(row => !result.votes.some(vote => vote.id === row.id))) {
          throw Error(tr("The reviewer did not address every finding."));
        }
      }
      if (this.reviewOnly) this.recordReview(role, result);
      job.results.push(result);
      stopInterval(role, job.results.length === job.payloads.length ? "done" : "queued", this.now());
      role.message = "";
    } catch (error) {
      if (this.endedAt != null) return;
      this.fail(job, error);
    }
  }

  async tick() {
    if (this.busy || this.endedAt != null || this.phase === "decide") return;
    this.busy = true;
    try {
      await Promise.all(this.jobs.filter(job => active(job.role)).map(job => this.poll(job)));
      if (this.paused || this.endedAt != null) return;
      if (this.jobs.every(job => job.role.status === "done")) this.advance();
      if (this.phase === "decide" || this.endedAt != null || this.jobs.some(job => job.role.status === "error")) return;
      const free = MAX_ACTIVE - this.jobs.filter(job => active(job.role)).length;
      const next = this.jobs.filter(job => job.role.status === "queued").slice(0, free);
      await Promise.all(next.map(job => this.dispatch(job)));
    } finally {
      this.busy = false;
    }
  }
}
