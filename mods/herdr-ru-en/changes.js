// Derived from Herdr App 0.1.18, defaults/mods/changes/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout with live translations and a local/remote Git graph.
import { tr, counted, language } from "./language.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Button, InputState, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { projectLocation as location } from "./projects.js";
import { closePanel, icon, iconButton, isPanelVisible, panelHeader } from "./workspace-ui.js";
import { diffScale, diffstat, diffTotals } from "./infographics.js";
import { watchFolder, theme, settings, window, props } from "herdr";
import { pathBatches, projectExec as exec, projectRead as readTextFile, sshExec, sshHost } from "./ssh.js";
import { STATUS_ARGS, repoStatus } from "./repo-status.js";

const UNCOMMITTED_ID = "__uncommitted__";
const LOG_FORMAT = "%x1e%H%x1f%h%x1f%P%x1f%an%x1f%at%x1f%D%x1f%s";

function parseRefs(raw) {
  if (!raw || !raw.trim()) return [];
  const refs = [];
  for (const part of raw.trim().split(", ").filter(Boolean)) {
    if (part.startsWith("HEAD -> ")) {
      refs.push({ kind: "head", name: part.slice(8).replace(/^refs\/heads\//, ""), isHead: true });
    } else if (part === "HEAD") {
      refs.push({ kind: "head", name: "HEAD", isHead: true });
    } else if (part.startsWith("tag: ")) {
      refs.push({ kind: "tag", name: part.slice(5).replace(/^refs\/tags\//, ""), isHead: false });
    } else if (part.startsWith("refs/remotes/")) {
      refs.push({ kind: "remote", name: part.slice("refs/remotes/".length), isHead: false });
    } else if (part.startsWith("refs/heads/")) {
      refs.push({ kind: "branch", name: part.slice("refs/heads/".length), isHead: false });
    } else {
      refs.push({ kind: part.includes("/") ? "remote" : "branch", name: part, isHead: false });
    }
  }
  return refs;
}

function parseLog(stdout) {
  if (!stdout) return [];
  const commits = [];
  for (const record of stdout.split("\x1e")) {
    const clean = record.replace(/^\r?\n|\r?\n$/g, "");
    if (!clean) continue;
    const parts = clean.split("\x1f");
    if (parts.length < 7) continue;
    const [hash, shortHash, parentsRaw, author, tsRaw, refsRaw, ...subjectParts] = parts;
    const parents = parentsRaw ? parentsRaw.trim().split(/\s+/).filter(Boolean) : [];
    const refs = parseRefs(refsRaw);
    commits.push({
      hash: hash.trim(), shortHash: shortHash.trim(), parents, isMerge: parents.length > 1,
      author: author.trim(), timestamp: Number(tsRaw) || 0, refs, isHead: refs.some(r => r.isHead),
      subject: subjectParts.join("\x1f").trim(),
    });
  }
  return commits;
}

function parseCommitFiles(stdout) {
  if (!stdout) return [];
  const tokens = stdout.split("\0");
  const statusMap = new Map(), order = [], statsMap = new Map();
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (!tok) { i++; continue; }
    const trimmed = tok.replace(/^\r?\n/, "");
    if (trimmed.startsWith(":")) {
      const code = (trimmed.split(/\s+/)[4] ?? "M")[0];
      if (code === "R" || code === "C") {
        const oldPath = tokens[i + 1] ?? "", newPath = tokens[i + 2] ?? "";
        i += 3;
        if (newPath && !statusMap.has(newPath)) { statusMap.set(newPath, { path: newPath, oldPath, status: code }); order.push(newPath); }
      } else {
        const path = tokens[i + 1] ?? "";
        i += 2;
        if (path && !statusMap.has(path)) { statusMap.set(path, { path, status: code }); order.push(path); }
      }
      continue;
    }
    const tabParts = trimmed.split("\t");
    if (tabParts.length >= 3) {
      const [a, d, ...rest] = tabParts;
      const binary = a === "-" || d === "-";
      const add = binary ? 0 : (Number(a) || 0), del = binary ? 0 : (Number(d) || 0);
      let path, oldPath;
      if (rest.length === 1 && rest[0] === "") { oldPath = tokens[i + 1] ?? ""; path = tokens[i + 2] ?? ""; i += 3; }
      else { path = rest.join("\t"); i += 1; }
      if (path) {
        const prev = statsMap.get(path) ?? { add: 0, del: 0, binary: false };
        statsMap.set(path, { add: prev.add + add, del: prev.del + del, binary: prev.binary || binary, oldPath: oldPath ?? prev.oldPath });
      }
      continue;
    }
    i++;
  }
  return order.map(path => {
    const meta = statusMap.get(path), stat = statsMap.get(path) ?? { add: 0, del: 0, binary: false };
    return { path, oldPath: meta.oldPath ?? stat.oldPath, status: meta.status, add: stat.add, del: stat.del, binary: stat.binary };
  });
}

function layoutGraph(commits, { includeUncommitted = false, headHash = null, uncommittedCount = 0 } = {}) {
  const items = [];
  if (includeUncommitted) {
    const resolvedHead = headHash || commits.find(c => c.isHead)?.hash || commits[0]?.hash || null;
    items.push({ id: UNCOMMITTED_ID, isUncommitted: true, uncommittedCount, hash: UNCOMMITTED_ID, parents: resolvedHead ? [resolvedHead] : [], isMerge: false, refs: [] });
  }
  for (const commit of commits) items.push({ ...commit, id: commit.hash, isUncommitted: false });
  const lanes = [];
  let nextColor = 0, maxLanes = 1;
  const rows = [];
  for (const item of items) {
    const matching = [];
    for (let i = 0; i < lanes.length; i++) if (lanes[i] && lanes[i].hash === item.hash) matching.push(i);
    let col, color, topConnected = false;
    const mergeIn = [];
    if (matching.length > 0) {
      col = matching[0]; color = lanes[col].color; topConnected = true;
      for (let m = 1; m < matching.length; m++) {
        const fromCol = matching[m];
        mergeIn.push({ fromCol, toCol: col, color: lanes[fromCol].color });
        lanes[fromCol] = null;
      }
    } else {
      const free = lanes.indexOf(null);
      col = free >= 0 ? free : lanes.length;
      color = item.isUncommitted ? -1 : nextColor++;
      lanes[col] = { hash: item.hash, color };
    }
    const passThrough = [];
    for (let i = 0; i < lanes.length; i++) if (i !== col && lanes[i]) passThrough.push({ col: i, color: lanes[i].color });
    let bottomConnected = false;
    const branchOut = [], parents = item.parents ?? [];
    if (parents.length === 0) {
      lanes[col] = null;
    } else {
      const p0 = parents[0];
      const existing0 = lanes.findIndex((l, idx) => idx !== col && l && l.hash === p0);
      if (existing0 >= 0) { branchOut.push({ fromCol: col, toCol: existing0, color }); lanes[col] = null; }
      else { lanes[col] = { hash: p0, color: item.isUncommitted ? nextColor++ : color }; bottomConnected = true; }
      for (let p = 1; p < parents.length; p++) {
        const pk = parents[p], existing = lanes.findIndex(l => l && l.hash === pk);
        if (existing >= 0) branchOut.push({ fromCol: col, toCol: existing, color: lanes[existing].color });
        else {
          const free = lanes.indexOf(null), newCol = free >= 0 ? free : lanes.length, newColor = nextColor++;
          lanes[newCol] = { hash: pk, color: newColor };
          branchOut.push({ fromCol: col, toCol: newCol, color: newColor });
        }
      }
    }
    let rowMaxCol = col;
    for (const pt of passThrough) if (pt.col > rowMaxCol) rowMaxCol = pt.col;
    for (const mi of mergeIn) if (mi.fromCol > rowMaxCol) rowMaxCol = mi.fromCol;
    for (const bo of branchOut) if (bo.toCol > rowMaxCol) rowMaxCol = bo.toCol;
    const laneCount = rowMaxCol + 1;
    if (laneCount > maxLanes) maxLanes = laneCount;
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();
    rows.push({ ...item, graph: { col, color, laneCount, topConnected, bottomConnected, passThrough, mergeIn, branchOut } });
  }
  return { rows, maxLanes };
}

function formatRelativeTime(timestamp, lang = "ru", nowSec = Math.floor(Date.now() / 1000)) {
  if (!timestamp) return "";
  const diff = Math.max(0, nowSec - timestamp);
  if (diff < 60) return lang === "ru" ? "только что" : "just now";
  const mins = Math.floor(diff / 60);
  if (mins < 60) return lang === "ru" ? `${mins} мин` : `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return lang === "ru" ? `${hours} ч` : `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return lang === "ru" ? `${days} дн` : `${days}d`;
  const date = new Date(timestamp * 1000);
  const dd = String(date.getDate()).padStart(2, "0"), mm = String(date.getMonth() + 1).padStart(2, "0");
  return `${dd}.${mm}.${String(date.getFullYear()).slice(-2)}`;
}

const key = () => JSON.stringify(location());
// Keep drafts in this mod session only, keyed by project, path and machine.
const drafts = new Map();
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const PAGE_SIZE = 100;
const LANE_WIDTH = 14;
const MAX_GRAPH_LANES = 8;
const GRAPH_ROW_HEIGHT = 48;
const FILE_LIMIT = 1000;
const ALL_BRANCHES = "all";
const LOCAL_REFS = "refs/heads/";
const REMOTE_REFS = "refs/remotes/";
const BRANCH_FORMAT = "%(refname)%00%(objectname)%00%(upstream)%00%(symref)%00%(upstream:remotename)%00%(upstream:remoteref)";
const REMOTE_CHECK_INTERVAL = 60000;
const syncLabels = {
  checking: "Checking remote branch…",
  incoming: "Incoming commits available",
  outgoing: "Local commits to push",
  diverged: "Incoming and outgoing commits",
  synced: "Branch is up to date",
  missing: "Remote branch does not exist",
  unknown: "Cannot check remote branch",
};

function output(result) {
  if (result.code !== 0) throw new Error((result.stderr || result.stdout).trim() || `Git exited with code ${result.code}`);
  return result.stdout;
}

const staleDiscard = "Files or the index changed. Review the changes and confirm again.";
// Git supplies the same shell on Windows and Unix. Record every index stage,
// link target and raw file hash on the machine that owns the repository.
const discardStateAlias = String.raw`!f() {
  git --literal-pathspecs ls-files --stage -z -- "$@" || return 1
  for path do
    shift
    if test -L "./$path"; then
      printf L; readlink "./$path" || return 1; printf '\000'
    elif test -f "./$path"; then
      if test -x "./$path"; then printf X; else printf F; fi
      set -- "$@" "$path"
    elif test -d "./$path"; then
      printf D
      # Restoring a blob over a directory can remove ignored files and repositories.
      if test "$(git cat-file -t "HEAD:$path" 2>/dev/null)" = blob ||
         test "$(git cat-file -t ":$path" 2>/dev/null)" = blob; then
        protected=$(git --literal-pathspecs ls-files --others --ignored --exclude-standard --directory -- "$path") || return 1
        if test -z "$protected"; then protected=$(find "./$path" -name '.[gG][iI][tT]' -prune -print) || return 1; fi
        if test -n "$protected"; then printf '%s' "$path" >&2; return 3; fi
      fi
    elif test ! -e "./$path"; then printf M
    else return 1
    fi
  done
  if test "$#" -gt 0; then git hash-object --no-filters -- "$@" || return 1; fi
  printf 'complete\000'
}; f`;

async function discardSnapshot(git, status) {
  if (!status?.endsWith("\0")) throw new Error(staleDiscard);
  const paths = new Set(status.slice(0, -1).split("\0").map(entry => entry.slice(3)));
  const revisions = [];
  for (const batch of pathBatches(paths)) {
    const result = await git(["-c", "alias.herdr-discard-state=" + discardStateAlias, "herdr-discard-state", ...batch]);
    if (result.code === 3) {
      const error = new Error("Move ignored files or nested repositories out of this folder before discarding changes.");
      error.folder = result.stderr;
      throw error;
    }
    const state = output(result);
    if (!state.endsWith("complete\0")) throw new Error(staleDiscard);
    revisions.push(state);
  }
  if (output(await git(STATUS_ARGS)) !== status) throw new Error(staleDiscard);
  return JSON.stringify(revisions);
}

async function readHead(git) {
  const [ref, hash] = await Promise.all([
    git(["symbolic-ref", "--quiet", "HEAD"]),
    git(["rev-parse", "--verify", "--quiet", "HEAD"]),
  ]);
  if (ref.code !== 1) output(ref);
  if (hash.code !== 1) output(hash);
  return { branchRef: ref.code === 0 ? ref.stdout.trim() : null, headHash: hash.code === 0 ? hash.stdout.trim() : null };
}

async function upstreamOf(git, ref) {
  return output(await git(["for-each-ref", "--format=%(upstream)", "--", ref])).trim();
}

async function gitRemotes(git) {
  return output(await git(["remote"])).split(/\r?\n/).filter(Boolean);
}

const branchName = ref => ref.replace(/^(refs\/heads\/|refs\/remotes\/)/, "");

function parseBranchesOutput(refs) {
  return refs.split(/\r?\n/).filter(Boolean).map(line => {
    const [ref, hash, upstream, symref, remote, remoteRef] = line.split("\0");
    return { ref, name: branchName(ref), hash, upstream, symref, remote, remoteRef, local: ref.startsWith(LOCAL_REFS) };
  }).filter(branch => !branch.symref);
}

async function readBranches(git, refs = [LOCAL_REFS, REMOTE_REFS]) {
  return parseBranchesOutput(output(await git(["for-each-ref", `--format=${BRANCH_FORMAT}`, "--", ...refs])));
}

async function readSyncState(git, branch, headHash) {
  const refs = output(await git(["-c", "credential.interactive=false", "ls-remote", "--refs", "--", branch.remote, branch.remoteRef], 15000));
  const tip = refs.split(/\r?\n/).map(line => line.split("\t")).find(([, ref]) => ref === branch.remoteRef)?.[0];
  if (!tip) return "missing";
  if (tip === headHash) return "synced";

  // A commit advertised by the server may not have been fetched in this clone yet.
  const local = await git(["rev-parse", "--verify", "--quiet", `${tip}^{commit}`]);
  if (local.code === 1) return "incoming";
  const remoteHash = output(local).trim();
  const counts = output(await git(["rev-list", "--left-right", "--count", `${headHash}...${remoteHash}`, "--"]));
  const [ahead, behind] = counts.trim().split(/\s+/).map(Number);
  if (behind) return ahead ? "diverged" : "incoming";
  return ahead ? "outgoing" : "synced";
}

// Collect the whole Git result before applying the UI limit to individual rows.
// Binary files have no text line count and do not obscure the other changes.
function applyNumstat(result, group) {
  const stats = new Map(), totals = { add: 0, del: 0 };
  for (const entry of result.split("\0")) {
    const [a, d, ...parts] = entry.split("\t");
    if (!parts.length) continue;
    const add = Number(a) || 0, del = Number(d) || 0;
    totals.add += add;
    totals.del += del;
    if (group) stats.set(parts.join("\t"), { add, del, binary: a === "-" || d === "-" });
  }
  if (group) {
    group.totals = totals;
    for (const file of group.files) if (!file.fresh) Object.assign(file, stats.get(file.path));
  }
  return totals;
}

const SSH_BATCH_SEP = "\0\x1eHERDR-GIT-SEP\x1e\0";
const SSH_REPO_META_SCRIPT = [
  'sep() { printf "\\000\\036HERDR-GIT-SEP\\036\\000"; }',
  'g() { git --no-optional-locks -c core.fsmonitor=false -c diff.autoRefreshIndex=false "$@"; }',
  'ref=$(g symbolic-ref --quiet HEAD 2>&1); ref_rc=$?',
  'hash=$(g rev-parse --verify --quiet HEAD 2>&1); hash_rc=$?',
  'printf "%s\\n%s" "$ref_rc" "$ref"; sep',
  'printf "%s\\n%s" "$hash_rc" "$hash"; sep',
  `g for-each-ref --format="${BRANCH_FORMAT}" refs/heads/ refs/remotes/ || exit 1`,
  'sep',
  'g remote || exit 1',
  'sep',
  'if [ "$1" = 1 ]; then g diff --cached --numstat -z --no-renames || exit 1; fi',
  'sep',
  'if [ "$2" = 1 ]; then g diff --numstat -z --no-renames || exit 1; fi',
].join("\n");

async function readSshRepoMeta(target, root, worktree) {
  const wantStaged = worktree.staged.count ? "1" : "0";
  const wantUnstaged = worktree.unstaged.count ? "1" : "0";
  const res = await sshExec(target, ["sh", "-c", SSH_REPO_META_SCRIPT, "sh", wantStaged, wantUnstaged], { cwd: root });
  const parts = output(res).split(SSH_BATCH_SEP);
  if (parts.length !== 6) throw new Error("Invalid SSH repository response");
  const splitRc = chunk => {
    const nl = chunk.indexOf("\n");
    return nl < 0 ? { code: Number(chunk), text: "" } : { code: Number(chunk.slice(0, nl)), text: chunk.slice(nl + 1).trim() };
  };
  const ref = splitRc(parts[0]), hash = splitRc(parts[1]);
  if (ref.code !== 0 && ref.code !== 1) throw new Error(ref.text || `Git exited with code ${ref.code}`);
  if (hash.code !== 0 && hash.code !== 1) throw new Error(hash.text || `Git exited with code ${hash.code}`);
  const branchRef = ref.code === 0 ? ref.text : null;
  const headHash = hash.code === 0 ? hash.text : null;
  const branches = parseBranchesOutput(parts[2]);
  const upstream = branches.find(branch => branch.ref === branchRef)?.upstream ?? "";
  const remotes = branchRef && !upstream ? parts[3].split(/\r?\n/).filter(Boolean) : [];
  if (wantStaged === "1") applyNumstat(parts[4], worktree.staged);
  if (wantUnstaged === "1") applyNumstat(parts[5], worktree.unstaged);
  return { branchRef, headHash, branches, upstream, remotes };
}

const emptyGroup = () => ({ count: 0, files: [], totals: { add: 0, del: 0 } });
const emptyWorktree = () => ({ count: 0, limited: false, staged: emptyGroup(), unstaged: emptyGroup() });

function parseWorktree(status) {
  const worktree = emptyWorktree(), paths = new Set(), untracked = [];
  function add(group, path, status, fresh = false) {
    group.count++;
    if (group.files.length < FILE_LIMIT) group.files.push({ path, status: status === "?" ? "A" : status, fresh });
  }
  for (const entry of status.split("\0")) {
    if (!entry) continue;
    const [index, work] = entry, path = entry.slice(3);
    paths.add(path);
    const fresh = index === "?";
    if (fresh && !path.endsWith("/")) untracked.push(path);
    const conflict = index === "U" || work === "U" || index === work && (index === "A" || index === "D");
    if (!fresh && !conflict && index !== " ") add(worktree.staged, path, index);
    if (work !== " " || conflict) add(worktree.unstaged, path, conflict ? "U" : work, fresh);
  }
  worktree.count = paths.size;
  worktree.limited = worktree.staged.count > FILE_LIMIT || worktree.unstaged.count > FILE_LIMIT;
  return { worktree, paths, untracked };
}

async function populateFileStats(git, group, staged) {
  if (!group.count) return;
  applyNumstat(output(await git(["diff", ...(staged ? ["--cached"] : []), "--numstat", "-z", "--no-renames"])), group);
}

// git diff omits untracked files. Count lines at the source without reading
// their contents into the app, following symlinks or changing the index.
// -I skips binaries, ^ matches blank lines and the final unterminated line.
async function countNewLines(git, paths, current) {
  const counts = new Map();
  let total = 0, partial = false;
  for (const batch of pathBatches(paths)) {
    if (!current()) break;
    try {
      const result = await git(["--literal-pathspecs", "grep", "--untracked", "-I", "--no-textconv",
        "--no-color", "--full-name", "-z", "-c", "-e", "^", "--", ...batch]);
      if (result.code !== 0 && result.code !== 1) { partial = true; continue; }
      if (result.stderr?.trim()) partial = true;
      for (const [, path, count] of result.stdout.matchAll(/([^\0]+)\0(\d+)\r?\n/g)) {
        counts.set(path, Number(count));
        total += Number(count);
      }
    } catch { partial = true; }
  }
  return { counts, total, partial };
}

async function populateTotals(git, { worktree, paths, untracked }, head, current) {
  const { staged, unstaged } = worktree;
  const overlap = staged.count + unstaged.count > worktree.count;
  // Before the initial commit the entire surviving file is an addition.
  const fromEmpty = overlap && !head;
  const extra = await countNewLines(git, fromEmpty ? [...paths].filter(path => !path.endsWith("/")) : untracked, current);
  if (!current()) return;
  for (const file of unstaged.files) {
    if (file.fresh && extra.counts.has(file.path)) {
      file.add = extra.counts.get(file.path);
      file.del = 0;
    }
  }
  const fresh = fromEmpty ? untracked.reduce((n, path) => n + (extra.counts.get(path) ?? 0), 0) : extra.total;
  unstaged.totals.add += fresh;
  unstaged.partial = extra.partial;
  worktree.partial = extra.partial;
  if (fromEmpty) {
    worktree.totals = { add: extra.total, del: 0 };
  } else if (overlap) {
    // A partially staged file may have the same lines edited twice. Compare
    // the final state to HEAD once rather than adding both intermediate diffs.
    try {
      const all = applyNumstat(output(await git(["diff", "--numstat", "-z", "--no-renames", head, "--"])));
      worktree.totals = { add: all.add + fresh, del: all.del };
    } catch {
      // A failed supplementary read must not disable staging or committing.
      worktree.totals = null;
    }
  } else {
    worktree.totals = { add: staged.totals.add + unstaged.totals.add, del: staged.totals.del + unstaged.totals.del };
  }
}

const historyArgs = (args, skip = 0) => ["log", "--topo-order", "--decorate=full", `--skip=${skip}`, "-n", String(PAGE_SIZE), `--format=${LOG_FORMAT}`, ...args, "--"];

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

function actionButton(t, id, label, enabled, click, variant = "secondary") {
  const primary = variant === "primary", danger = variant === "danger";
  // A virtual list row delegates clicks to its list and cannot own a button.
  const element = enabled && click ? Button.new(id).tab_index(0) : div().id(id);
  return element.h(30).px(8).min_w(0).flex().items_center().justify_center().rounded(6).text_size(12)
    .bg(enabled && primary ? t.solid : t.raised)
    .text_color(!enabled ? t.dim : primary ? t.solid_foreground : danger ? t.ansi1 : t.foreground)
    .when(enabled, e => e.cursor_pointer().hover(s => s.bg(primary ? t.solid : t.hover)).when(Boolean(click), el => el.on_click(click)))
    .accessibility_label(label)
    .child(div().min_w(0).truncate().child(label));
}

export default class Changes {
  init(_props, cx) {
    this.worktree = emptyWorktree();
    this.commits = [];
    this.graphRows = [];
    this.maxLanes = 1;
    this.hasMoreCommits = false;
    this.loadingMore = false;
    this.history = null;
    this.headHash = null;
    this.selected = UNCOMMITTED_ID; // UNCOMMITTED_ID | commit hash
    this.commitFilesCache = new Map();
    this.loadingCommitFiles = false;
    this.open = null; // file row and its section in the current selection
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
      if (this.message) drafts.set(this.context.key, this.message);
      else drafts.delete(this.context.key);
      if (wasEmpty !== !this.message.length || hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  close() {
    this.context?.watch?.pending?.cancel();
    this.sync = null;
    this.input?.release();
    this.input = null;
    this.handle?.release();
    this.handle = null;
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || !isPanelVisible("changes") || this.loading || this.operation?.context === context) return;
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
    const showWorkingTree = !this.graphChoice || this.graphChoice === ALL_BRANCHES || this.graphChoice === this.branchRef;
    const includeUncommitted = this.worktree.count > 0 && showWorkingTree;
    const { rows, maxLanes } = layoutGraph(this.commits, {
      includeUncommitted,
      headHash: this.headHash,
      uncommittedCount: this.worktree.count,
    });
    this.graphRows = rows;
    this.maxLanes = Math.max(1, Math.min(maxLanes, MAX_GRAPH_LANES));
  }

  activeCommit() {
    if (this.selected === UNCOMMITTED_ID) return null;
    return this.commits.find(c => c.hash === this.selected) ?? null;
  }

  checkRemote(git, context, cx, force) {
    const branch = this.branches.find(branch => branch.ref === this.branchRef);
    const headHash = this.headHash;
    if (!headHash || !branch?.upstream || !branch.remote || !branch.remoteRef) {
      this.sync = null;
      return;
    }
    const trackingHash = this.branches.find(ref => ref.ref === branch.upstream)?.hash;
    const key = JSON.stringify([this.root, branch.ref, branch.upstream, branch.remote, branch.remoteRef, headHash, trackingHash]);
    const previous = this.sync;
    if (previous?.key === key && (!previous.checkedAt || (!force && Date.now() - previous.checkedAt < REMOTE_CHECK_INTERVAL))) return;
    const sync = { key, branch, state: previous?.key === key ? previous.state : "checking" };
    this.sync = sync;
    // Keep local edits, commits and the graph available while the remote answers.
    cx.spawn(async task => {
      try {
        sync.state = await readSyncState(git, branch, headHash);
      } catch (error) {
        sync.state = "unknown";
        sync.detail = error.message ?? String(error);
      } finally {
        sync.checkedAt = Date.now();
        if (this.sync === sync && this.current(context)) task.notify();
      }
    });
  }

  refresh(cx, force = false, forceHistory = force) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      this.context?.watch?.pending?.cancel();
      this.context = { key: next, on, dirtyAt: 0 };
      this.root = null;
      this.worktree = emptyWorktree();
      this.commits = [];
      this.graphRows = [];
      this.maxLanes = 1;
      this.hasMoreCommits = false;
      this.loadingMore = false;
      this.history = null;
      this.graphChoice = null;
      this.branches = [];
      this.headHash = null;
      this.branchRef = null;
      this.upstream = "";
      this.remotes = [];
      this.sync = null;
      this.prompt = null;
      this.selected = UNCOMMITTED_ID;
      this.commitFilesCache = new Map();
      this.loadingCommitFiles = false;
      this.open = null;
      this.setLines([]);
      this.message = drafts.get(next) ?? "";
      this.input.set_value(this.message);
      this.graphFolded = null;
      this.error = null;
      this.note = null;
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
    if (this.loading || this.operation?.context === context) return;
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: force || visiting || context.catchUp,
      allowInactive: force || visiting,
    };
    const minPoll = sshHost(on) ? 30000 : 10000;
    context.catchUp = false;
    context.pollAt = context.watchAt = now + minPoll;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (!this.current(context)) return;
        if (top.code !== 0) {
          this.root = null;
          this.sync = null;
          this.worktree = emptyWorktree();
          this.history = null;
          this.commits = [];
          this.graphRows = [];
          this.selected = UNCOMMITTED_ID;
          this.prompt = null;
          this.open = null;
          this.setLines([]);
          this.error = "Not a git repository";
          return;
        }
        const root = top.stdout.trim(), git = (args, timeout) => exec("git", [...READ, ...args], { cwd: root, on, timeout });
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

        const parsed = parseWorktree(status.stdout);
        const { worktree } = parsed;
        const sshTargetName = sshHost(on);
        let branchRef, headHash, branches, upstream, remotes;
        if (sshTargetName) {
          ({ branchRef, headHash, branches, upstream, remotes } = await readSshRepoMeta(sshTargetName, root, worktree));
          if (!this.current(context)) return;
        } else {
          const [head, branchList] = await Promise.all([
            readHead(git), readBranches(git),
            populateFileStats(git, worktree.staged, true), populateFileStats(git, worktree.unstaged, false),
          ]);
          if (!this.current(context)) return;
          ({ branchRef, headHash } = head);
          branches = branchList;
          upstream = branches.find(branch => branch.ref === branchRef)?.upstream ?? "";
          remotes = branchRef && !upstream ? await gitRemotes(git) : [];
          if (!this.current(context)) return;
        }
        await populateTotals(git, parsed, headHash, () => this.current(context));
        if (!this.current(context)) return;
        const hasHead = Boolean(headHash);

        const rootChanged = root !== this.root;
        const headChanged = rootChanged || headHash !== this.headHash || branchRef !== this.branchRef;
        if (rootChanged) this.commitFilesCache.clear();
        if (headChanged || (!worktree.count && this.prompt?.action === "discard") ||
            (this.prompt?.action === "publish" && (upstream || remotes.length < 2))) this.prompt = null;
        this.root = root;
        this.on = on;
        this.hasHead = hasHead;
        this.headHash = headHash;
        this.branchRef = branchRef;
        this.branches = branches;
        this.upstream = upstream;
        this.remotes = remotes;
        this.worktree = worktree;
        this.statusSnapshot = status.stdout;
        this.error = null;
        this.checkRemote(git, context, cx, forceHistory);

        const viewed = branches.find(branch => branch.ref === this.graphChoice);
        if (!viewed && this.graphChoice !== ALL_BRANCHES) this.graphChoice = null;
        const tip = viewed?.hash ?? headHash;
        const args = this.graphChoice === ALL_BRANCHES && (hasHead || branches.length)
          ? ["--branches", "--remotes", ...(headHash ? [headHash] : [])] : tip ? [tip] : [];
        const historyKey = JSON.stringify([root, this.graphChoice, branchRef, headHash, branches]);
        if (forceHistory || this.history?.key !== historyKey) {
          const history = { key: historyKey, args };
          this.history = history;
          this.loadingMore = false;
          const log = args.length ? await git(historyArgs(args)) : null;
          if (!this.current(context) || this.history !== history) return;
          this.commits = log?.code === 0 ? parseLog(log.stdout) : [];
          this.hasMoreCommits = this.commits.length >= PAGE_SIZE;
          if (log && log.code !== 0) {
            this.history = null;
            this.note = { label: "Cannot load history", detail: (log.stderr || log.stdout).trim() };
          }
        }

        this.rebuildGraph();

        // Keep selection sensible after refresh / commit / project switch.
        if (this.selected !== UNCOMMITTED_ID && !this.commits.some(c => c.hash === this.selected)) {
          this.selected = UNCOMMITTED_ID;
          this.loadingCommitFiles = false;
          this.open = null;
          this.setLines([]);
        }

        if (this.selected === UNCOMMITTED_ID && this.open) {
          const { path, group } = this.open;
          const file = worktree[group].files.find(file => file.path === path);
          if (!file) {
            this.open = null;
            this.setLines([]);
          } else {
            const open = this.open;
            try { await this.loadUncommittedDiff(file, open, context); }
            catch { if (this.current(context) && this.open === open) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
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
    if (!this.root || !this.history || this.loading || this.loadingMore || !this.hasMoreCommits) return;
    const { context, root, on, history } = this, skip = this.commits.length;
    this.loadingMore = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("git", [...READ, ...historyArgs(history.args, skip)], { cwd: root, on });
        if (!this.current(context) || this.history !== history) return;
        const more = parseLog(output(r)), seen = new Set(this.commits.map(c => c.hash));
        for (const commit of more) {
          if (!seen.has(commit.hash)) { seen.add(commit.hash); this.commits.push(commit); }
        }
        this.hasMoreCommits = more.length >= PAGE_SIZE;
        this.rebuildGraph();
      } catch (e) {
        if (this.current(context) && this.history === history) this.note = { label: "Cannot load history", detail: String(e) };
      } finally {
        if (this.context === context && this.history === history) this.loadingMore = false;
        cx.notify();
      }
    });
  }

  selectRow(id, cx) {
    this.selected = this.selected === id ? UNCOMMITTED_ID : id;
    this.open = null;
    this.setLines([]);
    this.note = null;
    this.loadingCommitFiles = false;

    if (this.selected !== UNCOMMITTED_ID && !this.commitFilesCache.has(id) && this.root) {
      const context = this.context, root = this.root, on = this.on;
      this.loadingCommitFiles = true;
      cx.spawn(async (cx) => {
        try {
          const r = await exec("git", [...READ, "diff-tree", "--root", "--diff-merges=first-parent", "--no-commit-id", "-r", "-M", "--raw", "--numstat", "-z", id], { cwd: root, on });
          if (!this.current(context)) return;
          if (r.code !== 0) throw new Error(r.stderr || r.stdout || "git diff-tree failed");
          const parsed = parseCommitFiles(r.stdout);
          this.commitFilesCache.set(id, { files: parsed.slice(0, FILE_LIMIT), limited: parsed.length > FILE_LIMIT,
            count: parsed.length, totals: diffTotals({ count: parsed.length, files: parsed }) ?? { add: 0, del: 0 } });
        } catch (e) {
          if (this.current(context) && this.selected === id) this.note = { label: "Cannot load commit files", detail: String(e) };
        } finally {
          if (this.context === context && this.selected === id) this.loadingCommitFiles = false;
          cx.notify();
        }
      });
    }
    cx.notify();
  }

  async loadUncommittedDiff(file, open, context) {
    const { path, group } = open, { root, on } = this;
    let lines;
    if (file.fresh) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        file.del = 0;
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "--literal-pathspecs", "diff", ...(group === "staged" ? ["--cached"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    }
    if (this.current(context) && this.open === open) {
      this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "…" : line));
    }
  }

  async loadCommitFileDiff(hash, file, open, context) {
    const root = this.root, on = this.on;
    const paths = file.oldPath && file.oldPath !== file.path ? [file.oldPath, file.path] : [file.path];
    const r = await exec("git", [...READ, "--literal-pathspecs", "show", "--format=", "--diff-merges=first-parent", "--no-ext-diff", "--no-textconv", "--no-color", "-M", hash, "--", ...paths], { cwd: root, on });
    if (r.code !== 0) throw new Error(r.stderr);
    const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
    const lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    if (this.current(context) && this.open === open) {
      this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "…" : line));
    }
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.longest = Math.max(0, ...this.rows.map(row => displayColumns(row.text)));
    this.gutterChars = Math.max(4, String(Math.max(0, ...this.rows.map(row => row.number ?? 0))).length);
  }

  pickFile(file, group, cx) {
    if (this.open?.path === file.path && this.open.group === group) return this.closeDiff(cx);
    const open = { path: file.path, group };
    this.open = open;
    this.diffGraphOpen = false;
    this.setLines([]);
    this.note = null;
    const context = this.context, selected = this.selected;
    cx.spawn(async (cx) => {
      try {
        if (group) await this.loadUncommittedDiff(file, open, context);
        else await this.loadCommitFileDiff(selected, file, open, context);
      } catch (e) {
        if (this.current(context) && this.open === open) {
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

  canAct() {
    return Boolean(this.root && !this.error && !this.loading && !this.operation && this.current(this.context));
  }

  runOperation(cx, action, errorLabel, run) {
    const { root, on, context, headHash, branchRef } = this;
    const git = (args, timeout = 30000) => exec("git", args, { cwd: root, on, timeout });
    const verifyHead = async () => {
      const head = await readHead(git);
      if (head.headHash !== headHash || head.branchRef !== branchRef) throw new Error("The checked-out branch or commit changed. Try again.");
      return this.current(context);
    };
    this.operation = { context, action };
    this.prompt = null;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        await run(git, { on, context, headHash, branchRef, verifyHead });
      } catch (e) {
        if (this.current(context)) this.note = { label: errorLabel, detail: e.message ?? String(e), folder: e.folder };
      } finally {
        this.operation = null;
        if (this.current(context)) {
          if (action === "pull" || action === "push") this.sync = null;
          this.refresh(cx, true, false);
        }
        cx.notify();
      }
    });
    cx.notify();
  }

  commit(cx) {
    const draft = this.message, message = draft.trim();
    if (!this.canAct() || this.prompt || !this.worktree.staged.count || !message) return;
    this.runOperation(cx, "commit", "Commit failed", async (git, { context, verifyHead }) => {
      if (!await verifyHead()) return;
      output(await git(["commit", "-m", message]));
      if (drafts.get(context.key) === draft) drafts.delete(context.key);
      if (this.current(context) && this.message === draft) {
        this.message = "";
        this.input.set_value("");
      }
    });
  }

  updateIndex(group, path, cx) {
    if (!this.canAct() || this.prompt || !this.worktree[group].count) return;
    const staging = group === "unstaged";
    const args = staging ? ["add", "-A"] : ["reset", "-q"];
    this.runOperation(cx, "index", staging ? "Could not stage changes" : "Could not unstage changes", async (git, { verifyHead }) => {
      if (!await verifyHead()) return;
      output(await git(["--literal-pathspecs", ...args, "--", path ?? "."]));
    });
  }

  requestDiscard(cx) {
    if (!this.canAct() || this.prompt || !this.worktree.count) return;
    const { context, root, on, statusSnapshot: status } = this;
    const prompt = { action: "discard", status, snapshot: null };
    this.prompt = prompt;
    this.note = null;
    this.handle.focus();
    cx.spawn(async task => {
      try {
        const snapshot = await discardSnapshot(args => exec("git", args, { cwd: root, on }), status);
        if (this.prompt === prompt && this.current(context)) prompt.snapshot = snapshot;
      } catch (error) {
        if (this.prompt === prompt && this.current(context)) {
          this.prompt = null;
          this.note = { label: "Discard failed", detail: error.message ?? String(error), folder: error.folder };
          this.refresh(task, true, false);
        }
      } finally { task.notify(); }
    });
    cx.notify();
  }

  discard(cx) {
    if (!this.canAct() || this.prompt?.action !== "discard" || !this.prompt.snapshot || !this.worktree.count) return;
    const { status, snapshot } = this.prompt;
    this.runOperation(cx, "discard", "Discard failed", async (git, { on, headHash, verifyHead }) => {
      const operationFiles = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge/head-name", "rebase-apply/head-name", "rebase-apply/applying", "sequencer/todo"];
      const sshTargetName = sshHost(on);
      if (sshTargetName) {
        const check = await sshExec(sshTargetName, [
          "sh", "-c",
          'for name do p=$(git rev-parse --git-path "$name") || exit 1; if [ -f "$p" ]; then printf "BUSY"; exit 0; fi; done',
          "sh", ...operationFiles,
        ], { cwd: this.root });
        if (output(check) === "BUSY") throw new Error("Finish or abort the Git operation in progress first.");
      } else {
        const paths = output(await git(["rev-parse", "--path-format=absolute", ...operationFiles.flatMap(name => ["--git-path", name])])).trimEnd().split(/\r?\n/);
        const pending = await Promise.all(paths.map(path => readTextFile(path, { on })));
        if (pending.some(contents => contents !== null)) throw new Error("Finish or abort the Git operation in progress first.");
      }

      const entries = status.split("\0").filter(Boolean);
      const restore = [], clean = [];
      for (const entry of entries) {
        const group = entry.startsWith("??") ? clean : restore;
        group.push(entry.slice(3));
      }
      const source = headHash ?? (restore.length ? output(await git(["hash-object", "-t", "tree", "--stdin"])).trim() : null);
      if (await discardSnapshot(git, status) !== snapshot) throw new Error(staleDiscard);
      if (!await verifyHead()) return;
      // Only touch confirmed paths. Clean before restoring any edited .gitignore.
      for (const batch of pathBatches(clean)) output(await git(["--literal-pathspecs", "clean", "-fdq", "--", ...batch]));
      for (const batch of pathBatches(restore)) output(await git(["--literal-pathspecs", "restore", `--source=${source}`, "--staged", "--worktree", "--no-recurse-submodules", "--", ...batch]));
      if (output(await git(STATUS_ARGS))) throw new Error("Some changes are still present. Review the file list.");
    });
  }

  requestPublish(cx) {
    if (!this.canAct() || this.prompt || !this.hasHead || !this.branchRef || this.upstream) return;
    if (this.remotes.length === 1) this.publish(this.remotes[0], cx);
    if (this.remotes.length > 1) {
      this.prompt = { action: "publish" };
      this.note = null;
      this.handle.focus();
      cx.notify();
    }
  }

  publish(remote, cx) {
    if (!this.canAct() || !this.hasHead || !this.branchRef || this.upstream || !this.remotes.includes(remote)) return;
    this.runOperation(cx, "publish", "Publish failed", async (git, { branchRef, verifyHead }) => {
      if (await upstreamOf(git, branchRef) || !(await gitRemotes(git)).includes(remote)) {
        throw new Error("The remote configuration changed. Try again.");
      }
      if (!await verifyHead()) return;
      output(await git(["push", "--set-upstream", "--no-follow-tags", "--", remote, `${branchRef}:${branchRef}`], 120000));
    });
  }

  canSync(action) {
    if (!this.sync) return false;
    const { state } = this.sync;
    if (action === "pull") return state !== "missing";
    return action === "push" && !this.worktree.count && ["outgoing", "missing", "unknown", "checking"].includes(state);
  }

  syncBranch(action, cx) {
    if (!this.canAct() || this.prompt || !this.canSync(action)) return;
    const { branch } = this.sync, pull = action === "pull";
    this.runOperation(cx, action, pull ? "Pull failed" : "Push failed", async (git, { headHash, verifyHead }) => {
      const [current] = await readBranches(git, [branch.ref]);
      if (!current || current.remote !== branch.remote || current.remoteRef !== branch.remoteRef || current.upstream !== branch.upstream) {
        throw new Error("The remote configuration changed. Try again.");
      }
      if (!pull && output(await git(STATUS_ARGS))) throw new Error("Commit all changes before pushing.");
      if (!await verifyHead()) return;
      const args = pull ? ["pull", "--no-edit", "--", branch.remote, branch.remoteRef]
        : ["push", "--no-follow-tags", "--", branch.remote, `${headHash}:${branch.remoteRef}`];
      output(await git(args, 120000));
    });
  }

  toggleBranchPicker(action, cx) {
    if (this.prompt?.action === action) return this.cancelPrompt(cx);
    if (!this.canAct() || this.prompt) return;
    this.prompt = { action };
    this.handle.focus();
    cx.notify();
  }

  switchBranch(ref, cx) {
    const branch = this.branches.find(branch => branch.ref === ref && branch.local);
    if (!this.canAct() || this.prompt?.action !== "switch" || !branch) return;
    if (ref === this.branchRef) return this.cancelPrompt(cx);
    this.runOperation(cx, "switch", "Could not switch branches", async (git, { context, verifyHead }) => {
      if (!await verifyHead()) return;
      output(await git(["switch", "--no-guess", "--no-overwrite-ignore", "--no-recurse-submodules", "--", branch.name]));
      if (this.current(context)) {
        this.graphChoice = null;
        this.selectRow(UNCOMMITTED_ID, cx);
      }
    });
  }

  chooseGraph(ref, cx) {
    if (!this.canAct() || this.prompt?.action !== "graph") return;
    if (ref !== null && ref !== ALL_BRANCHES && !this.branches.some(branch => branch.ref === ref)) return;
    this.cancelPrompt(cx);
    if (ref === this.graphChoice) return;
    this.graphChoice = ref;
    this.history = null;
    this.commits = [];
    this.hasMoreCommits = this.loadingMore = false;
    if (this.selected !== UNCOMMITTED_ID) this.selectRow(UNCOMMITTED_ID, cx);
    this.rebuildGraph();
    this.refresh(cx, true, false);
  }

  cancelPrompt(cx) {
    this.prompt = null;
    cx.notify();
  }

  gutter(size) { return Math.ceil(this.gutterChars * charWidth(size)) + 2; }

  diffToolbar(t, commitFiles, available) {
    const { path, group } = this.open;
    const files = group ? this.worktree[group].files : commitFiles?.files ?? [];
    const index = files.findIndex(file => file.path === path);
    const file = files[index];
    const section = group ? tr(group === "staged" ? "Staged changes" : "Unstaged changes")
      : this.activeCommit()?.shortHash;
    const step = (delta, cx) => {
      if (this.open?.path !== path || this.open.group !== group || !this.current(this.context)) return;
      this.pickFile(files[(index + delta + files.length) % files.length], group, cx);
    };
    return h_flex().h(49).flex_none().px(7).gap(4).items_center().bg(t.surface).border_b(1).border_color(t.border)
      .child(iconButton(t, "close-diff", tr("Back to changes") + " (Esc)", icon("files"), (_e, cx) => this.closeDiff(cx)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_ellipsis_middle().font_medium().text_size(12.5).tooltip(path).child(path))
        .child(div().truncate().text_size(11).text_color(t.muted).child([section,
          index >= 0 && files.length > 1 ? `${index + 1} / ${files.length}` : ""].filter(Boolean).join(" · "))))
      .when(!this.compact && Boolean(file), el => el.child(this.stats(t, file)))
      .when(Boolean(group && file), el => el.child(this.indexButton(t, group, path, available && !this.prompt)))
      .when(files.length > 1 && index >= 0, el => el
        .child(iconButton(t, "prev-diff", tr("Previous file"), icon("chevron-left"), (_e, cx) => step(-1, cx)))
        .child(iconButton(t, "next-diff", tr("Next file"), icon("chevron-right"), (_e, cx) => step(1, cx))));
  }

  diffRow({ kind, number, text }, t, size) {
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(height).flex_none().gap(4).items_center().when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().w(14).flex_none().text_center().text_color(kind === "+" ? t.ansi2 : t.ansi1)
        .child(kind === "+" ? "+" : kind === "-" ? "−" : ""))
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
    const bg = ref.kind === "head" ? t.selected : ref.kind === "tag" ? t.ansi3 + "28" : ref.kind === "branch" ? t.ansi2 + "24" : t.raised;
    const fg = ref.kind === "head" ? t.accent : ref.kind === "tag" ? t.ansi3 : ref.kind === "branch" ? t.ansi2 : t.muted;
    return div().px(4).py(1).rounded(4).flex_none().max_w(96).truncate().text_size(11).bg(bg).text_color(fg).child(ref.name);
  }

  renderGraphRow(row, laneCols, lang, nowSec, t) {
    const isSelected = this.selected === row.id;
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
      .child(this.renderGraphCell(row, laneCols, t))
      .when(row.isUncommitted, e => e.child(
        h_flex().flex_1().min_w(0).items_center().gap(6)
            .child(div().font_medium().text_size(12).text_color(t.foreground).truncate().child(tr("Working files")))
            .child(div().px(4).py(1).rounded(4).bg(t.raised).text_size(10).text_color(t.muted).flex_none()
              .child(counted(row.uncommittedCount, "file", "files", "файл", "файла", "файлов")))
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

  indexButton(t, group, path, enabled) {
    const staged = group === "staged";
    const label = tr(staged ? (path ? "Unstage file" : "Unstage all") : (path ? "Stage file" : "Stage all"));
    // Git paths here are relative. Reserve "all-files" exclusively for the group action.
    const key = path === "all-files" ? "/all-files" : path ?? "all-files";
    const id = `index-${group}-${key}`;
    const control = enabled ? Button.new(id).tab_index(0).flex() : h_flex().id(id);
    return control.h(24).flex_none().items_center().justify_center()
      .rounded(5).text_size(15).text_color(t.muted).tooltip(label).accessibility_label(path ? label + " · " + path : label)
      .when(path != null, el => el.w(24))
      .when(path == null, el => el.px(7).gap(4).bg(t.raised))
      .when(enabled, e => e.cursor_pointer().hover(s => s.bg(t.selected).text_color(t.foreground))
        .on_click((_e, cx) => this.updateIndex(group, path, cx)))
      .child(icon(staged ? "minus" : "plus", 13))
      .when(path == null, el => el.child(div().text_size(11.5).font_medium().child(tr("All"))));
  }

  stats(t, file, showZeros = false) {
    return h_flex().flex_none().gap(7).items_center().text_size(showZeros ? 12.5 : 11.5).font_family("Cascadia Mono")
      .when(showZeros, el => el.font_semibold())
      .when(showZeros || file.add > 0, e => e.child(div().text_color(file.add ? t.ansi2 : t.dim).child(`+${file.add}`)))
      .when(showZeros || file.del > 0, e => e.child(div().text_color(file.del ? t.ansi1 : t.dim).child(`−${file.del}`)));
  }

  totalRow(t, group, count, working) {
    const totals = group.totals ?? (working ? null : diffTotals({ count, files: group.files }));
    const label = tr(group.partial ? "Partial total" : "Total");
    const hint = tr(!totals ? "Line totals unavailable" : group.partial ? "Some file counts are unavailable." : working
      ? "Line changes since HEAD, including new text files." : "Lines added and removed in this commit.");
    return h_flex().id("changes-total").flex_none().h(31).px(13).gap(8).items_center()
      .tooltip(hint).bg(t.surface).text_size(12).border_b(1).border_color(t.border)
      .child(div().min_w(0).truncate().font_medium().child(label))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted)
        .child(counted(count, "file", "files", "файл", "файла", "файлов")))
      .child(totals ? this.stats(t, totals, true) : div().min_w(0).truncate().text_color(t.dim).child(hint));
  }

  renderFileRow(f, t, group, editable, scale) {
    const parts = f.path.split("/"), name = parts.pop();
    const dir = parts.join("/");
    const renamed = f.oldPath && f.oldPath !== f.path;
    const open = this.open?.path === f.path && this.open.group === group;
    const rowId = `${group ?? this.selected}-${f.path}`;
    return h_flex()
      .id(`change-${rowId}`)
      .h(28)
      .w_full()
      .flex_none()
      .px(8)
      .gap(4)
      .items_center()
      .rounded(7)
      .when(open, e => e.bg(t.selected))
      .hover(s => s.bg(open ? t.selected : t.hover))
      .child(h_flex().id(`file-preview-${rowId}`).flex_1().h_full().min_w(0).items_center().gap(7).cursor_pointer()
        .tooltip(renamed ? f.oldPath + " → " + f.path : f.path).accessibility_label(tr("View diff") + " · " + f.path)
        .when(Boolean(group), e => e.on_click((_e, cx) => this.pickFile(f, group, cx)))
        .child(div().w(12).flex_none().text_size(11).text_color(statusColor(f.status, t)).child(f.status))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).truncate().text_ellipsis_middle().child(renamed ? `${f.oldPath.split("/").pop()} → ${name}` : name))
          .when(Boolean(dir), e => e.child(div().min_w(0).text_size(11).text_color(t.dim).truncate().child(dir))))
        .when(Boolean(f.binary || (f.fresh && f.add == null)), el =>
          el.child(div().text_size(11).text_color(t.dim).child(tr(f.binary ? "Binary" : "New"))))
        .when(f.add > 0 || f.del > 0, e => e.child(this.stats(t, f))
          .when(!this.compact, cell => cell.child(diffstat(t, f, scale)))))
      .when(Boolean(group), e => e.child(this.indexButton(t, group, f.path, editable)));
  }

  renderWorkingFiles(t, editable) {
    const { staged, unstaged } = this.worktree;
    const scale = Math.max(diffScale(staged.files), diffScale(unstaged.files));
    return ["staged", "unstaged"].flatMap(group => {
      const { count, files } = this.worktree[group];
      if (!count) return [];
      const totals = this.worktree[group].totals ?? diffTotals(this.worktree[group]);
      return [
        h_flex().h(32).flex_none().px(8).gap(7).items_center().text_color(t.muted).text_size(12)
          .child(div().font_semibold().min_w(0).truncate().child(tr(group === "staged" ? "Staged changes" : "Unstaged changes")))
          .child(div().text_color(t.dim).child(String(count)))
          .child(div().flex_1())
          .when(Boolean(totals), e => e.child(this.stats(t, totals)))
          .when(Boolean(this.worktree[group].partial), e => e.child(div().text_color(t.dim)
            .tooltip(tr("Some file counts are unavailable.")).child("*")))
          .child(this.indexButton(t, group, null, editable)),
        ...files.map(file => this.renderFileRow(file, t, group, editable, scale)),
      ];
    });
  }

  commitFileList(t, commitFiles) {
    const selected = this.selected;
    const prefix = `file-${selected}-`;
    const scale = diffScale(commitFiles);
    return v_virtual_list(
      "commit-files-list",
      commitFiles.length,
      28,
      index => `${prefix}${commitFiles[index].path}`,
      range => commitFiles.slice(range.start, range.end).map(file => this.renderFileRow(file, t, null, false, scale)),
    ).size_full().on_item_click((itemKey, cx) => {
      if (this.selected !== selected || !itemKey.startsWith(prefix)) return;
      const path = itemKey.slice(prefix.length);
      const files = this.commitFilesCache.get(selected)?.files ?? commitFiles;
      const file = files.find(entry => entry.path === path);
      if (file) this.pickFile(file, null, cx);
    });
  }

  commitGraphList(t, lang, nowSec) {
    return v_virtual_list(
      "git-graph-list",
      this.graphRows.length + (this.hasMoreCommits ? 1 : 0),
      GRAPH_ROW_HEIGHT,
      index => {
        const row = this.graphRows[index];
        return row ? `graph-${row.id}` : "graph-load-more";
      },
      range => {
        const items = [];
        for (let index = range.start; index < range.end; index++) {
          const row = this.graphRows[index];
          if (row) items.push(this.renderGraphRow(row, this.maxLanes, lang, nowSec, t));
          else items.push(h_flex().h(GRAPH_ROW_HEIGHT).px(10).items_center().child(
            actionButton(t, "load-more-commits", tr(this.loadingMore ? "Loading history…" : "Load more commits"), !this.loadingMore, null).flex_1()));
        }
        return items;
      },
    ).size_full().on_item_click((itemKey, cx) => {
      if (itemKey === "graph-load-more") {
        if (!this.loadingMore) this.loadMoreCommits(cx);
      } else if (itemKey.startsWith("graph-")) {
        this.selectRow(itemKey.slice("graph-".length), cx);
      }
    });
  }

  branchTrigger(t, action, label, title, canAct) {
    const open = this.prompt?.action === action;
    const hasOptions = action === "graph" || this.branches.some(branch => branch.local);
    const available = open || (hasOptions && canAct && !this.prompt);
    return h_flex().id(`changes-${action}`).px(6).h(24).min_w(0).gap(5).items_center().rounded(4)
      .text_size(11).text_color(t.muted).tooltip(title).accessibility_label(title)
      .when(open, e => e.bg(t.selected))
      .when(available, e => e.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.toggleBranchPicker(action, cx)))
      .when(action === "switch", e => e.child(svg("mods/workspace-chrome/branch.svg").size(12).flex_none()))
      .child(div().min_w(0).truncate().child(label))
      .when(hasOptions, e => e.child(div().flex_none().text_size(9).child(open ? "▴" : "▾")));
  }

  renderBranchPicker(t, mode, available) {
    const graph = mode === "graph", chosen = graph ? this.graphChoice : this.branchRef;
    const option = (ref, name) => h_flex().id(`branch-option-${mode}-${ref ?? "current"}`).h(26).flex_none().px(7).gap(6)
      .items_center().rounded(4).text_size(12).tooltip(name).accessibility_label(name)
      .when(ref === chosen, e => e.bg(t.selected))
      .when(available, e => e.cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => graph ? this.chooseGraph(ref, cx) : this.switchBranch(ref, cx)))
      .child(div().w(12).flex_none().text_color(t.accent).child(ref === chosen ? "✓" : " "))
      .child(div().min_w(0).truncate().child(name));
    const local = this.branches.filter(branch => branch.local), remote = this.branches.filter(branch => !branch.local);
    const rowsHeight = ((graph ? 2 : 0) + local.length + (graph ? remote.length : 0)) * 26 + (graph && remote.length > 0 ? 20 : 0);
    return v_flex().id(`branch-picker-${mode}`).flex_none().h(Math.min(146, 7 + Math.max(rowsHeight, 26))).overflow_y_scrollbar().px(6).py(3)
      .border_b(1).border_color(t.border)
      .when(graph, e => e.child(option(null, tr("Current branch"))).child(option(ALL_BRANCHES, tr("All branches"))))
      .children(local.map(branch => option(branch.ref, branch.name)))
      .when(graph && remote.length > 0, e => e.child(div().px(8).py(2).flex_none().text_size(11).text_color(t.dim).child(tr("Remote branches")))
        .children(remote.map(branch => option(branch.ref, branch.name))));
  }

  renderSync(t, available) {
    const { branch, state, detail } = this.sync;
    const remoteBranch = branchName(branch.remoteRef);
    const upstream = branch.remote === "." ? remoteBranch : `${branch.remote}/${remoteBranch}`;
    const target = `${branch.name} ↔ ${upstream}`;
    const status = tr(syncLabels[state]);
    const action = this.operation?.context === this.context ? this.operation?.action : null;
    const incoming = state === "incoming" || state === "diverged";
    const enabled = available && !this.prompt;
    return h_flex().flex_none().h(42).px(10).gap(6).items_center().border_b(1).border_color(t.border)
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(11).text_color(t.muted).tooltip(target).child(target))
        .child(div().truncate().text_size(11).text_color(incoming ? t.accent : t.dim).tooltip(detail || status).child(status)))
      .child(actionButton(t, "git-pull", tr(action === "pull" ? "Pulling…" : "Pull"), enabled && this.canSync("pull"),
        (_e, cx) => this.syncBranch("pull", cx), incoming ? "primary" : "secondary").h(26).flex_none()
        .tooltip(`git pull · ${branch.name} ← ${upstream}`))
      .child(actionButton(t, "git-push", tr(action === "push" ? "Pushing…" : "Push"), enabled && this.canSync("push"),
        (_e, cx) => this.syncBranch("push", cx), state === "outgoing" ? "primary" : "secondary").h(26).flex_none()
        .tooltip(this.worktree.count ? tr("Commit all changes before pushing.") : `git push · ${branch.name} → ${upstream}`));
  }

  renderControls(t, available) {
    const action = this.operation?.context === this.context ? this.operation?.action : null;
    const staged = this.worktree.staged.count;
    const canCommit = available && !this.prompt && Boolean(staged && this.message.trim());
    const hint = !staged ? "Stage files with + before committing." : !this.message.trim() ? "Enter a commit message" : "Commit staged changes";
    const cancel = () => actionButton(t, "changes-cancel", tr("Cancel"), true, (_e, cx) => this.cancelPrompt(cx)).flex_none();
    const confirming = this.prompt?.action === "discard" || this.prompt?.action === "publish";
    return v_flex().flex_none().px(12).py(10).gap(7).border_b(1).border_color(t.border)
      .when(!confirming, el => el.child(
        h_flex().gap(6).when(this.compact, bar => bar.flex_col().items_stretch())
          .child(div().id("commit-message").relative().h(32).min_w(0).px(9).flex().items_center()
            .when(!this.compact, box => box.flex_1()).when(this.compact, box => box.w_full())
            .rounded(6).bg(t.chrome).border_1().border_color(this.typing ? t.accent : t.input)
            .cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .when(!this.message.length, e => e.child(div().absolute().left(9).right(8).top(7).truncate()
              .text_size(12.5).text_color(t.dim).child(tr("Commit message"))))
            .child(Input.new(this.input).w_full().h_full().accessibility_label(tr("Commit message")).text_size(12.5).text_color(t.foreground)))
          .child(actionButton(t, "commit", tr(action === "commit" ? "Committing…" : "Commit"), canCommit,
            (_e, cx) => this.commit(cx), "primary").h(32).px(12).flex_none().when(this.compact, b => b.w_full()).tooltip(tr(hint))))
        .when(!staged && this.worktree.count > 0, e => e.child(div().text_size(11.5).text_color(t.muted).child(tr(hint)))))
      .when(this.prompt?.action === "discard", e => e.child(
        v_flex().p(8).gap(6).rounded(6).border_1().border_color(t.ansi1).text_size(12)
          .child(div().whitespace_normal().child(tr(this.prompt.snapshot
            ? "Restore files and delete untracked files in this repository? This cannot be undone." : "Checking file contents…")))
          .child(h_flex().gap(6).justify_end()
            .child(cancel())
            .child(actionButton(t, "confirm-discard", tr("Discard changes"), available && Boolean(this.prompt.snapshot), (_e, cx) => this.discard(cx), "danger")))))
      .when(this.prompt?.action === "publish", e => e.child(
        v_flex().p(8).gap(6).rounded(6).border_1().border_color(t.border).text_size(12)
          .child(h_flex().gap(6).items_center()
            .child(div().flex_1().min_w(0).child(tr("Choose a remote to publish this branch")))
            .child(cancel()))
          .child(v_flex().id("publish-remotes").max_h(108).overflow_y_scroll().gap(4)
            .children(this.remotes.map(remote => actionButton(t, `publish-${remote}`, remote, available,
              (_e, cx) => this.publish(remote, cx)).flex_none().tooltip(remote))))));
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);

    const t = theme(), size = settings().font_size, lang = language(), nowSec = Math.floor(Date.now() / 1000);
    const bare = props()?.bare === true;
    const branch = this.branchRef ? branchName(this.branchRef) : tr("Detached HEAD");
    const graphLabel = this.graphChoice === ALL_BRANCHES ? tr("All branches") : this.graphChoice ? branchName(this.graphChoice) : branch;
    const switching = this.operation?.action === "switch" && this.operation.context === this.context;
    const activeCommit = this.activeCommit();
    const working = this.selected === UNCOMMITTED_ID;
    const commitFiles = this.commitFilesCache.get(this.selected);
    const fileCount = working ? this.worktree.count : commitFiles?.count ?? commitFiles?.files.length ?? 0;
    const limited = working ? this.worktree.limited : commitFiles?.limited;
    const showDiff = Boolean(this.open);
    const diffId = showDiff ? "changes-diff-" + this.selected + "-" + this.open.group + "-" + this.open.path : null;
    const { staged, unstaged } = this.worktree;
    const available = this.canAct();
    const rows = working ? staged.files.length + unstaged.files.length : fileCount;
    const graphFolded = showDiff ? !this.diffGraphOpen : this.graphFolded ?? (this.short && working && fileCount > 0);
    const graphHint = tr(graphFolded ? "Show commit graph" : "Hide commit graph");
    const groups = working ? Number(staged.count > 0) + Number(unstaged.count > 0) : 0;
    const sectionHeight = working ? groups * 32 : 32;
    const fileListHeight = Math.min(320, 10 + Math.max(rows, 1) * 28 + sectionHeight + (limited ? 24 : 0));
    const confirming = this.prompt?.action === "discard" || this.prompt?.action === "publish";
    const showComposer = confirming || (working && !showDiff && (this.worktree.count || this.message || this.typing));
    const publish = this.branchRef && !this.upstream && this.hasHead && this.remotes.length;
    const publishing = this.operation?.context === this.context && this.operation?.action === "publish";
    const publishLabel = tr(publishing ? "Publishing…" : "Publish branch") +
      (this.remotes.length === 1 && !publishing ? " · " + this.remotes[0] : "");
    const emptyFiles = this.loadingCommitFiles ? "Loading commit files…" : activeCommit ? "No file changes in this commit" : "No uncommitted changes";

    return v_flex().id("changes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(8).bg(t.background).border_1().border_color(t.border))
      .on_size_change((size, cx) => {
        const compact = size.width / settings().zoom < 320;
        const short = size.height / settings().zoom < 496;
        if (this.compact !== compact || this.short !== short) {
          this.compact = compact;
          this.short = short;
          cx.notify();
        }
      })
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (this.prompt) { this.cancelPrompt(cx); cx.stop_propagation(); }
          else if (this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
          else if (this.open) { this.closeDiff(cx); cx.stop_propagation(); }
        }
      })
      .child(panelHeader(t, bare)
        .child(div().font_semibold().flex_none().child(tr("Changes")))
        .child(div().flex_1())
        .when(Boolean(this.root), el => el.child(
          this.branchTrigger(t, "switch", switching ? tr("Switching branches…") : branch,
            [tr("Switch working branch"), branch, this.upstream ? "→ " + branchName(this.upstream) :
              !this.remotes.length && this.branchRef ? tr("No Git remote") : ""].filter(Boolean).join(" · "), available)))
        .child(iconButton(t, "changes-refresh", tr("Refresh"), "↻", (_e, cx) => this.refresh(cx, true)))
        .when(!bare, el => el.child(closePanel(t))))
      .when(this.prompt?.action === "switch", el => el.child(this.renderBranchPicker(t, "switch", available)))
      .when(Boolean(this.root && fileCount > 0), el => el.child(
        this.totalRow(t, working ? this.worktree : commitFiles, fileCount, working)))
      .when(Boolean(this.root && showComposer), el => el.child(this.renderControls(t, available)))
      .when(this.error === "Not a git repository", el => el.child(
        v_flex().p(16).gap(8).text_color(t.muted).child(icon("git-branch", 20))
          .child(tr("This folder is not a Git repository."))))
      .when(Boolean(this.note || (this.error && this.error !== "Not a git repository")), el => el.child(
        v_flex().id("changes-note").flex_none().max_h(82).overflow_y_scroll().px(10).py(6).gap(2).text_size(11).text_color(t.ansi1)
          .child(tr(this.note?.label ?? this.error))
          .when(Boolean(this.note?.detail), e => e.child(div().whitespace_normal().child(tr(this.note.detail))))
          .when(Boolean(this.note?.folder), e => e.child(div().whitespace_normal().child(this.note.folder)))))
      .when(!this.root && !this.error, el => el.child(div().px(14).py(8).text_color(t.dim)
        .child(tr(this.loading ? "Loading changes…" : "No folder"))))

      .when(Boolean(this.root), el => el.child(
        v_flex().flex_1().min_h(0).when(!showDiff && !graphFolded, e => e.max_h(fileListHeight))
          .when(!showDiff, list => list.child(v_flex().flex_1().min_h(0)
            .when(!working, e => e.child(h_flex().h(32).flex_none().pl(6).pr(10).gap(6).items_center().bg(t.surface)
              .child(iconButton(t, "working-tree", tr("Back to changes"), icon("chevron-left"),
                (_e, cx) => this.selectRow(UNCOMMITTED_ID, cx)))
              .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium()
                .tooltip(activeCommit ? activeCommit.shortHash + " · " + activeCommit.subject : tr("Changed files"))
                .child(activeCommit?.subject || activeCommit?.shortHash || tr("Changed files")))))
            .child(div().flex_1().min_h(0).relative()
              .when(working || !fileCount, e => e
                .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(5)
                  .when(working && fileCount > 0, el => el.children(this.renderWorkingFiles(t, available && !this.prompt)))
                  .when(!fileCount, el => el.child(h_flex().h(28).px(8).gap(7).items_center().text_color(t.muted).text_size(12)
                    .when(working && !this.loading, e => e.child(icon("circle-check", 15).text_color(t.done)))
                    .child(tr(emptyFiles)))))
                .when(fileCount > 0, el => el.child(Scrollbar.vertical("changes-list").absolute().inset_0())))
              .when(!working && fileCount > 0, e => e
                .child(v_flex().absolute().inset_0().p(5).child(this.commitFileList(t, commitFiles?.files ?? [])))
                .child(Scrollbar.vertical("commit-files-list").viewport_from_layout().absolute().inset_0())))
            .when(limited, e => e.child(div().px(10).py(4).flex_none().text_size(11).text_color(t.dim)
              .child(tr(working ? "Showing up to 1,000 files per group" : "Showing the first 1,000 files"))))))
          .when(showDiff, e => e.child(this.diffToolbar(t, commitFiles, available))
            .when(!this.rows.length && !this.note, row => row.child(div().px(12).py(8).text_color(t.dim).child(tr("Loading changes…"))))
            .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
              .child(div().id("scroll-" + diffId).size_full().overflow_x_scrollbar()
                .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + this.gutter(size) + 30)).h_full()
                  .child(v_virtual_list(diffId, this.rows.length, rowHeight(size), (i) => String(i),
                    (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size))).size_full())))
              .child(Scrollbar.vertical(diffId).viewport_from_layout().absolute().inset_0())))
      ))

      .when(Boolean(this.root), el => el.child(
        v_flex().flex_none()
          .when(working && !showDiff && this.worktree.count > 0 && !confirming, footer => footer.child(
            h_flex().px(10).pb(6).items_center().justify_end()
              .child(div().id("discard-all").px(6).py(4).rounded(5).text_size(11.5).text_color(t.dim)
                .accessibility_label(tr("Discard all changes…"))
                .when(available && !this.prompt, e => e.cursor_pointer().hover(s => s.text_color(t.ansi1).bg(t.hover))
                  .on_click((_e, cx) => this.requestDiscard(cx)))
                .child(tr(this.operation?.action === "discard" ? "Discarding…" : "Discard all changes…")))))
          .when(Boolean(this.sync), e => e.child(this.renderSync(t, available)))
          .when(Boolean(publish && !confirming), e => e.child(
            h_flex().px(10).py(5).child(actionButton(t, "publish-branch", publishLabel, available && !this.prompt,
              (_e, cx) => this.requestPublish(cx)).flex_1().tooltip(publishLabel))))
      ))
      .when(Boolean(this.root), el => el.child(
        v_flex().min_h(0).border_t(1).border_color(t.border)
          .when(!graphFolded, e => e.flex_1()).when(graphFolded, e => e.flex_none())
          .child(h_flex().h(36).flex_none().pl(6).pr(10).gap(6).items_center().bg(t.surface)
            .child(h_flex().id("toggle-graph").flex_1().min_w(0).h(28).px(5).gap(6).items_center().rounded(6)
              .cursor_pointer().tooltip(graphHint).accessibility_label(graphHint).hover(s => s.bg(t.hover))
              .on_click((_e, cx) => {
                if (this.prompt?.action === "graph") this.cancelPrompt(cx);
                if (showDiff) this.diffGraphOpen = !this.diffGraphOpen;
                else this.graphFolded = !graphFolded;
                cx.notify();
              })
              .child(icon(graphFolded ? "chevron-right" : "chevron-down", 13).text_color(t.muted))
              .child(div().min_w(0).text_size(12.5).font_semibold().truncate().child(tr("Commit graph"))))
            .when(!graphFolded, e => e.child(this.branchTrigger(t, "graph", graphLabel, tr("Choose branch history"), available))))
          .when(!graphFolded, e => e
            .when(this.prompt?.action === "graph", box => box.child(this.renderBranchPicker(t, "graph", available)))
            .child(div().flex_1().min_h(0).relative()
              .child(this.graphRows.length
                ? v_flex().absolute().inset_0().py(4).child(this.commitGraphList(t, lang, nowSec))
                : div().p(10).text_color(t.dim).child(tr(this.loading ? "Loading history…" : "No commits yet")))
              .when(this.graphRows.length > 0, box => box.child(Scrollbar.vertical("git-graph-list").viewport_from_layout().absolute().inset_0()))))
      ));
  }
}
