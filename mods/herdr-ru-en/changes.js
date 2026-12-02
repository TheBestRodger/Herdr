// Derived from Herdr App 0.1.18, defaults/mods/changes/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout with live translations and a local/remote Git graph.
import { tr, counted, language } from "./language.js";
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { projectLocation as location } from "./projects.js";
import { watchFolder, theme, settings, window, props } from "herdr";
import { projectExec as exec, projectRead as readTextFile } from "./ssh.js";
import {
  UNCOMMITTED_ID,
  LOG_FORMAT,
  parseLog,
  parseCommitFiles,
  layoutGraph,
  formatRelativeTime,
} from "./git-graph.js";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

const key = () => JSON.stringify(location());
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const PAGE_SIZE = 100;
const LANE_WIDTH = 14;
const MAX_GRAPH_LANES = 8;
const GRAPH_ROW_HEIGHT = 44;

const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

// Keep room for spacing marks and give wide glyphs at least two columns.
function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) {
    if (glyph.length === 1) columns++;
  }
  return columns;
}

// The diff was laid out for 11px text: 20px rows, 7px characters.
const rowHeight = size => Math.ceil(size * 1.8), charWidth = size => size * 0.64;

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " " }; }
    return { kind: "", text: line };
  });
}

function laneColor(colorIndex, t) {
  if (colorIndex < 0) return t.blocked;
  const palette = [t.accent, t.ansi2, t.ansi5, t.ansi3, t.ansi6, t.ansi4];
  return palette[colorIndex % palette.length];
}

function statusColor(status, t) {
  if (status === "A") return t.ansi2;
  if (status === "D" || status === "U") return t.ansi1;
  if (status === "R" || status === "C") return t.ansi6;
  return t.blocked;
}

export default class Changes {
  init(_props, cx) {
    this.files = [];
    this.commits = [];
    this.graphRows = [];
    this.maxLanes = 1;
    this.hasMoreCommits = false;
    this.loadingMore = false;
    this.logLoaded = false;
    this.headHash = null;
    this.selected = null; // UNCOMMITTED_ID | commit hash | null
    this.commitFilesCache = new Map();
    this.loadingCommitFiles = false;
    this.open = null; // opened file path in current selection
    this.rows = [];
    this.longest = 0;
    this.gutterChars = 4;
    this.message = "";
    this.handle = cx.focus_handle();
    this.input = InputState.new(); // The localized placeholder is drawn behind this same editor.
    this.input.on("change", (_e, cx) => {
      const wasEmpty = !this.message.length;
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (wasEmpty !== !this.message.length || hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading || this.busy) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  // One visit to a folder: results from an earlier visit to the same folder are stale too.
  current(context) {
    return this.context === context && key() === context.key;
  }

  rebuildGraph() {
    const includeUncommitted = this.files.length > 0;
    const { rows, maxLanes } = layoutGraph(this.commits, {
      includeUncommitted,
      headHash: this.headHash,
      uncommittedCount: this.files.length,
    });
    this.graphRows = rows;
    this.maxLanes = Math.max(1, Math.min(maxLanes, MAX_GRAPH_LANES));
  }

  activeFiles() {
    if (this.selected === UNCOMMITTED_ID) return this.files;
    if (!this.selected) return [];
    return this.commitFilesCache.get(this.selected)?.files ?? [];
  }

  activeLimited() {
    if (this.selected === UNCOMMITTED_ID) return this.limited;
    if (!this.selected) return false;
    return Boolean(this.commitFilesCache.get(this.selected)?.limited);
  }

  activeCommit() {
    if (!this.selected || this.selected === UNCOMMITTED_ID) return null;
    return this.commits.find(c => c.hash === this.selected) ?? null;
  }

  refresh(cx, force = false) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      this.context?.watch?.pending?.cancel();
      this.context = { key: next, on, dirtyAt: 0 };
      this.root = null;
      this.files = [];
      this.commits = [];
      this.graphRows = [];
      this.maxLanes = 1;
      this.hasMoreCommits = false;
      this.loadingMore = false;
      this.logLoaded = false;
      this.headHash = null;
      this.selected = null;
      this.commitFilesCache = new Map();
      this.loadingCommitFiles = false;
      this.open = null;
      this.setLines([]);
      this.message = "";
      this.input.set_value("");
      this.error = null;
      this.note = null;
      this.limited = false;
      this.loading = false;
    }
    // A load left behind in another folder (a slow git, a read that never ends) must not hold this one.
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading || this.busy) return;
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: force || visiting || context.catchUp,
      allowInactive: force || visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (!this.current(context)) return;
        if (top.code !== 0) {
          this.root = null;
          this.files = [];
          this.commits = [];
          this.graphRows = [];
          this.selected = null;
          this.open = null;
          this.setLines([]);
          this.error = "Not a git repository";
          return;
        }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        this.watch(root, context, cx);
        const scan = await repoStatus(root, on, request, cx, () => this.context === context);
        if (!scan || !this.current(context)) return;
        const { status, started, pollAt, watchAt } = scan;
        context.lastStatus = started;
        context.pollAt = pollAt;
        context.watchAt = watchAt;
        // A failed scan still answers the edit that asked for it: retrying at once would spin.
        if (context.dirtyAt <= started) context.dirtyAt = 0;
        if (scan.error) throw scan.error;
        if (status.code !== 0) throw new Error(status.stderr);
        if (request.urgent && request.after > started) context.catchUp = true;

        const headRes = await git(["rev-parse", "--verify", "HEAD"]);
        if (!this.current(context)) return;
        const hasHead = headRes.code === 0;
        const headHash = hasHead ? headRes.stdout.trim() : null;

        const entries = status.stdout.split("\0").filter(Boolean), shown = entries.slice(0, 1000);
        const tracked = shown.some(entry => !entry.startsWith("??"));
        const stats = {};
        const results = !tracked ? [] : hasHead
          ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])]
          : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) {
          if (result.code !== 0) throw new Error(result.stderr);
          for (const entry of result.stdout.split("\0")) {
            const [a, d, ...parts] = entry.split("\t");
            if (!parts.length) continue;
            const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
            stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
          }
        }
        const files = [];
        for (const entry of shown) {
          const xy = entry.slice(0, 2), path = entry.slice(3), fresh = xy === "??";
          const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
          const s = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
          const stat = stats[path] ?? { add: 0, del: 0 };
          files.push({ path, status: s, fresh, ...stat });
        }
        if (!this.current(context)) return;

        const needLog = visiting || force || !this.logLoaded || headHash !== this.headHash;
        this.root = root;
        this.on = on;
        this.hasHead = hasHead;
        this.headHash = headHash;
        this.files = files;
        this.limited = entries.length > 1000;
        this.error = null;

        if (needLog) {
          if (force) this.commitFilesCache.clear();
          if (hasHead) {
            const logRes = await git(["log", "--all", "--topo-order", "-n", String(PAGE_SIZE), `--format=${LOG_FORMAT}`]);
            if (!this.current(context)) return;
            if (logRes.code === 0) {
              const commits = parseLog(logRes.stdout);
              this.commits = commits;
              this.hasMoreCommits = commits.length >= PAGE_SIZE;
            } else {
              this.commits = [];
              this.hasMoreCommits = false;
            }
          } else {
            this.commits = [];
            this.hasMoreCommits = false;
          }
          this.logLoaded = true;
        }

        this.rebuildGraph();

        // Keep selection sensible after refresh / commit / project switch.
        if (visiting) {
          this.selected = files.length > 0 ? UNCOMMITTED_ID : null;
        } else if (this.selected === UNCOMMITTED_ID && files.length === 0) {
          this.selected = null;
          this.open = null;
          this.setLines([]);
        } else if (this.selected && this.selected !== UNCOMMITTED_ID && !this.commits.some(c => c.hash === this.selected)) {
          this.selected = files.length > 0 ? UNCOMMITTED_ID : null;
          this.open = null;
          this.setLines([]);
        }

        if (this.selected === UNCOMMITTED_ID && this.open) {
          if (!files.some((f) => f.path === this.open)) {
            this.open = null;
            this.setLines([]);
          } else {
            try { await this.loadUncommittedDiff(this.open, context); }
            catch { if (this.current(context)) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
          }
        }
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  loadMoreCommits(cx) {
    if (!this.root || this.loadingMore || !this.hasMoreCommits) return;
    const context = this.context, root = this.root, on = this.on, skip = this.commits.length;
    this.loadingMore = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("git", [...READ, "log", "--all", "--topo-order", `--skip=${skip}`, "-n", String(PAGE_SIZE), `--format=${LOG_FORMAT}`], { cwd: root, on });
        if (!this.current(context)) return;
        if (r.code === 0) {
          const more = parseLog(r.stdout);
          const seen = new Set(this.commits.map(c => c.hash));
          for (const commit of more) {
            if (!seen.has(commit.hash)) { seen.add(commit.hash); this.commits.push(commit); }
          }
          this.hasMoreCommits = more.length >= PAGE_SIZE;
          this.rebuildGraph();
        } else {
          this.hasMoreCommits = false;
        }
      } catch (e) {
        if (this.current(context)) this.note = { label: "Cannot load commit files", detail: String(e) };
      } finally {
        if (this.context === context) this.loadingMore = false;
        cx.notify();
      }
    });
  }

  selectRow(id, cx) {
    if (this.selected === id && !this.open) {
      this.selected = null;
      this.note = null;
      cx.notify();
      return;
    }
    this.selected = id;
    this.open = null;
    this.setLines([]);
    this.note = null;

    if (id !== UNCOMMITTED_ID && !this.commitFilesCache.has(id) && this.root) {
      const context = this.context, root = this.root, on = this.on;
      this.loadingCommitFiles = true;
      cx.spawn(async (cx) => {
        try {
          const r = await exec("git", [...READ, "diff-tree", "--root", "--first-parent", "-m", "--no-commit-id", "-r", "-M", "--raw", "--numstat", "-z", id], { cwd: root, on });
          if (!this.current(context)) return;
          if (r.code !== 0) throw new Error(r.stderr || r.stdout || "git diff-tree failed");
          const parsed = parseCommitFiles(r.stdout);
          this.commitFilesCache.set(id, { files: parsed.slice(0, 1000), limited: parsed.length > 1000 });
        } catch (e) {
          if (this.current(context)) this.note = { label: "Cannot load commit files", detail: String(e) };
        } finally {
          if (this.context === context && this.selected === id) this.loadingCommitFiles = false;
          cx.notify();
        }
      });
    }
    cx.notify();
  }

  async loadUncommittedDiff(path, context) {
    const file = this.files.find((f) => f.path === path), root = this.root, on = this.on;
    if (!file) return;
    let lines;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(this.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    }
    if (this.current(context) && this.selected === UNCOMMITTED_ID && this.open === path) {
      this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "…" : line));
    }
  }

  async loadCommitFileDiff(hash, file, context) {
    const root = this.root, on = this.on;
    const paths = file.oldPath && file.oldPath !== file.path ? [file.oldPath, file.path] : [file.path];
    const r = await exec("git", [...READ, "show", "--format=", "--first-parent", "-m", "--no-ext-diff", "--no-textconv", "--no-color", "-M", hash, "--", ...paths], { cwd: root, on });
    if (r.code !== 0) throw new Error(r.stderr);
    const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
    const lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    if (this.current(context) && this.selected === hash && this.open === file.path) {
      this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "…" : line));
    }
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.longest = Math.max(0, ...this.rows.map(row => displayColumns(row.text)));
    this.gutterChars = Math.max(4, String(Math.max(0, ...this.rows.map(row => row.number ?? 0))).length);
  }

  pickFile(file, cx) {
    if (this.open === file.path) {
      this.open = null;
      this.setLines([]);
      this.note = null;
      cx.notify();
      return;
    }
    this.open = file.path;
    this.setLines([]);
    this.note = null;
    const context = this.context, selected = this.selected;
    cx.spawn(async (cx) => {
      try {
        if (selected === UNCOMMITTED_ID) await this.loadUncommittedDiff(file.path, context);
        else await this.loadCommitFileDiff(selected, file, context);
      } catch (e) {
        if (this.current(context) && this.selected === selected && this.open === file.path) {
          this.note = { label: "Cannot preview this diff (too large or unreadable)", detail: String(e) };
        }
      }
      cx.notify();
    });
    cx.notify();
  }

  closeDiff(cx) {
    this.open = null;
    this.setLines([]);
    this.note = null;
    cx.notify();
  }

  commit(cx) {
    if (!this.message.trim() || !this.root || this.busy || this.loading || this.context?.key !== key()) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (this.current(context)) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (this.current(context)) this.note = { label: "Commit failed", detail: String(e) }; }
      finally { this.busy = false; this.refresh(cx, true); cx.notify(); }
    });
    cx.notify();
  }

  gutter(size) { return Math.ceil(this.gutterChars * charWidth(size)) + 2; }

  diffRow({ kind, number, text }, t, size) {
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(height).flex_none().gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(kind === "" ? tr(text) : text));
  }

  renderGraphCell(row, laneCols, t) {
    const g = row.graph;
    const width = laneCols * LANE_WIDTH + 6;
    const cy = Math.floor(GRAPH_ROW_HEIGHT / 2);
    const xOf = (c) => Math.min(c, MAX_GRAPH_LANES - 1) * LANE_WIDTH + Math.floor(LANE_WIDTH / 2);
    const nodeX = xOf(g.col);
    const nodeColor = laneColor(g.color, t);
    const parts = [];

    // 1. Pass-through lanes (full height vertical lines).
    for (const pt of g.passThrough) {
      if (pt.col >= MAX_GRAPH_LANES) continue;
      parts.push(div().absolute().left(xOf(pt.col) - 1).top(0).w(2).h(GRAPH_ROW_HEIGHT).bg(laneColor(pt.color, t)));
    }

    // 2. Vertical line into this node from above.
    if (g.topConnected) {
      parts.push(div().absolute().left(nodeX - 1).top(0).w(2).h(cy).bg(nodeColor));
    }

    // 3. Vertical line out of this node downward.
    if (g.bottomConnected) {
      parts.push(div().absolute().left(nodeX - 1).top(cy).w(2).h(GRAPH_ROW_HEIGHT - cy).bg(nodeColor));
    }

    // 4. Converging merge-in lines from above into this node.
    for (const mi of g.mergeIn) {
      const x1 = xOf(mi.fromCol), x2 = xOf(mi.toCol), c = laneColor(mi.color, t);
      parts.push(div().absolute().left(x1 - 1).top(0).w(2).h(cy).bg(c));
      if (x1 !== x2) {
        parts.push(div().absolute().left(Math.min(x1, x2) - 1).top(cy - 1).w(Math.abs(x2 - x1) + 2).h(2).bg(c));
      }
    }

    // 5. Diverging branch-out / merge-parent lines downward from this node.
    for (const bo of g.branchOut) {
      const x1 = xOf(bo.fromCol), x2 = xOf(bo.toCol), c = laneColor(bo.color, t);
      if (x1 !== x2) {
        parts.push(div().absolute().left(Math.min(x1, x2) - 1).top(cy - 1).w(Math.abs(x2 - x1) + 2).h(2).bg(c));
      }
      parts.push(div().absolute().left(x2 - 1).top(cy).w(2).h(GRAPH_ROW_HEIGHT - cy).bg(c));
    }

    // 6. Commit / Merge / Uncommitted node dot.
    if (row.isUncommitted || row.isMerge) {
      parts.push(
        div().absolute().left(nodeX - 5).top(cy - 5).size(10).rounded(5).bg(nodeColor)
          .flex().items_center().justify_center()
          .child(div().size(4).rounded(2).bg(t.background))
      );
    } else {
      parts.push(div().absolute().left(nodeX - 4).top(cy - 4).size(8).rounded(4).bg(nodeColor));
    }

    return div().w(width).h(GRAPH_ROW_HEIGHT).flex_none().relative().children(parts);
  }

  renderRefBadge(ref, t) {
    const bg = ref.kind === "head" ? t.accent : ref.kind === "tag" ? t.ansi3 + "28" : ref.kind === "branch" ? t.ansi2 + "24" : t.raised;
    const fg = ref.kind === "head" ? t.solid_foreground : ref.kind === "tag" ? t.ansi3 : ref.kind === "branch" ? t.ansi2 : t.muted;
    return div().px(4).py(1).rounded(4).flex_none().max_w(96).truncate().text_size(10).bg(bg).text_color(fg).child(ref.name);
  }

  renderGraphRow(row, laneCols, lang, nowSec, t, cx) {
    const isSelected = this.selected === row.id;
    const add = row.isUncommitted ? this.files.reduce((n, f) => n + f.add, 0) : 0;
    const del = row.isUncommitted ? this.files.reduce((n, f) => n + f.del, 0) : 0;
    const shownRefs = (row.refs ?? []).slice(0, 2);
    const extraRefs = Math.max(0, (row.refs ?? []).length - shownRefs.length);

    return h_flex()
      .id(`graph-row-${row.id}`)
      .h(GRAPH_ROW_HEIGHT)
      .w_full()
      .flex_none()
      .pr(10)
      .pl(6)
      .gap(6)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .when(isSelected, e => e.bg(t.selected))
      .hover(s => s.bg(isSelected ? t.selected : t.hover))
      .on_click((_e, cx) => this.selectRow(row.id, cx))
      .child(this.renderGraphCell(row, laneCols, t))
      .when(row.isUncommitted, e => e.child(
        v_flex().flex_1().min_w(0).justify_center().gap(2)
          .child(h_flex().items_center().gap(6).min_w(0)
            .child(div().font_medium().text_size(12).text_color(t.blocked).truncate().child(tr("Uncommitted changes")))
            .child(div().px(4).py(1).rounded(4).bg(t.raised).text_size(10).text_color(t.muted).flex_none()
              .child(counted(this.files.length, "file", "files", "файл", "файла", "файлов"))))
          .child(h_flex().items_center().gap(8).text_size(11)
            .when(add > 0, el => el.child(div().text_color(t.ansi2).child(`+${add}`)))
            .when(del > 0, el => el.child(div().text_color(t.ansi1).child(`−${del}`))))
      ))
      .when(!row.isUncommitted, e => e.child(
        v_flex().flex_1().min_w(0).justify_center().gap(2)
          .child(h_flex().items_center().gap(4).min_w(0)
            .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(row.subject || row.shortHash))
            .children(shownRefs.map(ref => this.renderRefBadge(ref, t)))
            .when(extraRefs > 0, el => el.child(div().text_size(10).text_color(t.dim).flex_none().child(`+${extraRefs}`))))
          .child(h_flex().items_center().gap(5).min_w(0).text_size(11).text_color(t.dim)
            .child(div().max_w(130).min_w(0).truncate().text_color(t.muted).child(row.author))
            .child(div().flex_none().child("·"))
            .child(div().flex_none().child(formatRelativeTime(row.timestamp, lang, nowSec)))
            .child(div().flex_none().child("·"))
            .child(div().flex_none().child(row.shortHash))
            .when(row.isMerge, el => el.child(div().px(4).rounded(3).bg(t.ansi5 + "24").text_color(t.ansi5).text_size(10).flex_none().child(tr("Merge")))))
      ));
  }

  renderFileRow(f, t) {
    const parts = f.path.split("/"), name = parts.pop();
    const dir = parts.length ? parts.join("/") + "/" : "";
    const renamed = f.oldPath && f.oldPath !== f.path;
    return h_flex()
      .id(`change-${this.selected}-${f.path}`)
      .h(28)
      .flex_none()
      .px(8)
      .gap(8)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .when(this.open === f.path, (e) => e.bg(t.selected))
      .hover((s) => s.bg(this.open === f.path ? t.selected : t.hover))
      .on_click((_e, cx) => this.pickFile(f, cx))
      .child(div().w(14).flex_none().text_size(11).text_color(statusColor(f.status, t)).child(f.status))
      .child(h_flex().flex_1().min_w(0)
        .child(div().text_color(t.dim).truncate().child(dir))
        .child(div().max_w(260).min_w(0).truncate().child(renamed ? `${f.oldPath.split("/").pop()} → ${name}` : name)))
      .when(f.add > 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.ansi2).child(`+${f.add}`)))
      .when(f.del > 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);

    const t = theme(), size = settings().font_size, lang = language(), nowSec = Math.floor(Date.now() / 1000);
    const bare = props()?.bare === true;
    const uncommAdd = this.files.reduce((n, f) => n + f.add, 0);
    const uncommDel = this.files.reduce((n, f) => n + f.del, 0);
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading);

    const activeFiles = this.activeFiles();
    const activeAdd = activeFiles.reduce((n, f) => n + f.add, 0);
    const activeDel = activeFiles.reduce((n, f) => n + f.del, 0);
    const activeCommit = this.activeCommit();
    const showDiff = Boolean(this.open);
    const showFiles = Boolean(this.selected);
    const showCommitBar = this.selected === UNCOMMITTED_ID && this.files.length > 0;
    const laneCols = this.maxLanes;

    return v_flex().id("changes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
          else if (this.open) { this.closeDiff(cx); cx.stop_propagation(); }
        }
      })
      // Panel header
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).child(tr("Changes")))
        .when(this.files.length > 0, el => el.child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.blocked)
          .child(counted(this.files.length, "file", "files", "файл", "файла", "файлов"))))
        .child(div().flex_1())
        .when(uncommAdd > 0, el => el.child(div().text_size(11).text_color(t.ansi2).child(`+${uncommAdd}`)))
        .when(uncommDel > 0, el => el.child(div().text_size(11).text_color(t.ansi1).child(`−${uncommDel}`)))
        .when(Boolean(this.root), el => el.child(
          div().id("changes-refresh").size(24).flex().items_center().justify_center().rounded(6).cursor_pointer()
            .text_size(13).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip(tr("Refresh")).accessibility_label(tr("Refresh"))
            .on_click((_e, cx) => this.refresh(cx, true))
            .child("↻")
        )))

      // Collapsed graph bar when viewing a file diff
      .when(showDiff, el => el.child(
        h_flex().h(34).flex_none().px(10).gap(8).items_center().bg(t.raised).border_b(1).border_color(t.border)
          .child(div().id("back-to-graph").px(8).py(3).rounded(6).cursor_pointer().text_size(11).bg(t.background).border_1().border_color(t.border)
            .text_color(t.foreground).hover(s => s.bg(t.hover))
            .on_click((_e, cx) => this.closeDiff(cx))
            .child(`← ${tr("Graph")}`))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted)
            .child(activeCommit ? `${activeCommit.shortHash} · ${activeCommit.subject}` : tr("Uncommitted changes")))
      ))

      // Git Graph section (full height when no commit selected, top half when inspecting commit files, hidden when diff is open)
      .when(!showDiff, el => el.child(
        div().flex_1().min_h(120).relative().when(showFiles, e => e.border_b(1).border_color(t.border))
          .child(v_flex().id("git-graph-list").absolute().inset_0().overflow_y_scroll().py(4)
            .children(this.graphRows.map(row => this.renderGraphRow(row, laneCols, lang, nowSec, t, cx)))
            .when(this.hasMoreCommits, e => e.child(
              div().id("load-more-commits").mx(10).my(6).h(28).flex().items_center().justify_center().rounded(6)
                .border_1().border_color(t.border).bg(t.raised).text_size(11).text_color(t.muted)
                .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => this.loadMoreCommits(cx))
                .child(this.loadingMore ? tr("Loading history…") : tr("Load more commits"))
            ))
            .when(!this.graphRows.length, e => e.child(
              div().p(12).text_color(t.dim).child(tr(this.error || (this.loading ? "Loading changes…" : this.root ? "No commits yet" : "No folder")))
            )))
          .child(Scrollbar.vertical("git-graph-list").absolute().inset_0())
      ))

      // Selected commit / uncommitted details + file list
      .when(showFiles, el => el.child(
        v_flex()
          .when(!showDiff, e => e.flex_1().min_h(120))
          .when(showDiff, e => e.flex_none().h(Math.min(168, Math.max(44, activeFiles.length * 28 + 44))))
          .min_h(0)
          .when(showDiff, e => e.border_b(1).border_color(t.border))
          // Selection header bar
          .child(h_flex().h(32).flex_none().px(12).gap(6).items_center().bg(t.raised).border_b(1).border_color(t.border)
            .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium()
              .text_color(activeCommit ? t.foreground : t.blocked)
              .child(activeCommit ? activeCommit.subject || activeCommit.shortHash : tr("Uncommitted changes")))
            .when(Boolean(activeCommit), e => e.child(div().flex_none().text_size(10.5).text_color(t.dim).child(activeCommit.author)))
            .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).flex_none()
              .child(counted(activeFiles.length, "file", "files", "файл", "файла", "файлов")))
            .when(activeAdd > 0, e => e.child(div().flex_none().text_size(11).text_color(t.ansi2).child(`+${activeAdd}`)))
            .when(activeDel > 0, e => e.child(div().flex_none().text_size(11).text_color(t.ansi1).child(`−${activeDel}`))))
          // File list
          .child(div().flex_1().min_h(36).relative()
            .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6)
              .children(activeFiles.map(f => this.renderFileRow(f, t)))
              .when(!activeFiles.length, e => e.child(div().p(8).text_color(t.dim).child(
                tr(this.loadingCommitFiles ? "Loading commit files…" : activeCommit ? "No file changes in this commit" : "No uncommitted changes")
              ))))
            .child(Scrollbar.vertical("changes-list").absolute().inset_0()))
          .when(this.activeLimited(), e => e.child(div().px(12).py(4).text_size(11).text_color(t.dim).child(tr("Showing the first 1,000 files"))))
      ))

      // Diff viewer (shown when a file is clicked)
      .when(showDiff, el => el.child(
        div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
          .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
            .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + this.gutter(size) + 20)).h_full()
              .child(v_virtual_list("changes-diff", this.rows.length, rowHeight(size), (i) => String(i),
                (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size))).size_full())))
          .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
      ))

      // Error/info note banner
      .when(Boolean(this.note), (e) => e.child(div().px(10).py(6).text_size(11).text_color(t.ansi1).child(`${tr(this.note.label)} · ${this.note.detail}`)))

      // Commit input bar (shown when inspecting uncommitted changes)
      .when(showCommitBar, el => el.child(
        h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
          .child(div().id("commit-message").relative().flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .when(!this.message.length, e => e.child(div().absolute().left(10).right(8).top(6).truncate().text_size(12).text_color(t.dim).child(tr("Commit message"))))
            .child(Input.new(this.input).w_full().h_full().accessibility_label(tr("Commit message")).text_size(12).text_color(t.foreground)))
          .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? tr("Committing…") : tr("Commit")))
      ));
  }
}
