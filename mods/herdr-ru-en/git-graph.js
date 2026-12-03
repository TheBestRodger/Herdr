// Git log parsing, commit file-list parsing, and swimlane graph layout.
// Pure JS (no host dependencies) so it works identically for local, SSH, and remote repos.

export const UNCOMMITTED_ID = "__uncommitted__";
export const LOG_FORMAT = "%x1e%H%x1f%h%x1f%P%x1f%an%x1f%at%x1f%D%x1f%s";

export function parseRefs(raw) {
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

export function parseLog(stdout) {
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
      hash: hash.trim(),
      shortHash: shortHash.trim(),
      parents,
      isMerge: parents.length > 1,
      author: author.trim(),
      timestamp: Number(tsRaw) || 0,
      refs,
      isHead: refs.some(r => r.isHead),
      subject: subjectParts.join("\x1f").trim(),
    });
  }
  return commits;
}

// Parses `git diff-tree --root --diff-merges=first-parent --no-commit-id -r -M --raw --numstat -z <hash>`.
export function parseCommitFiles(stdout) {
  if (!stdout) return [];
  const tokens = stdout.split("\0");
  const statusMap = new Map();
  const order = [];
  const statsMap = new Map();
  let i = 0;

  while (i < tokens.length) {
    const tok = tokens[i];
    if (!tok) { i++; continue; }

    // Raw format entry starts with ":" (possibly preceded by newline between sections).
    const trimmed = tok.replace(/^\r?\n/, "");
    if (trimmed.startsWith(":")) {
      const fields = trimmed.split(/\s+/);
      const rawStatus = fields[4] ?? "M";
      const code = rawStatus[0];
      if (code === "R" || code === "C") {
        const oldPath = tokens[i + 1] ?? "";
        const newPath = tokens[i + 2] ?? "";
        i += 3;
        if (newPath && !statusMap.has(newPath)) {
          statusMap.set(newPath, { path: newPath, oldPath, status: code });
          order.push(newPath);
        }
      } else {
        const path = tokens[i + 1] ?? "";
        i += 2;
        if (path && !statusMap.has(path)) {
          statusMap.set(path, { path, status: code });
          order.push(path);
        }
      }
      continue;
    }

    // Numstat format entry: "add\tdel\tpath" or "add\tdel\t" followed by oldPath, newPath.
    const tabParts = trimmed.split("\t");
    if (tabParts.length >= 3) {
      const [a, d, ...rest] = tabParts;
      const binary = a === "-" || d === "-";
      const add = binary ? 0 : (Number(a) || 0);
      const del = binary ? 0 : (Number(d) || 0);
      let path;
      let oldPath;
      if (rest.length === 1 && rest[0] === "") {
        oldPath = tokens[i + 1] ?? "";
        path = tokens[i + 2] ?? "";
        i += 3;
      } else {
        path = rest.join("\t");
        i += 1;
      }
      if (path) {
        const prev = statsMap.get(path) ?? { add: 0, del: 0, binary: false };
        statsMap.set(path, { add: prev.add + add, del: prev.del + del, binary: prev.binary || binary, oldPath: oldPath ?? prev.oldPath });
      }
      continue;
    }

    i++;
  }

  const files = [];
  for (const path of order) {
    const meta = statusMap.get(path);
    const stat = statsMap.get(path) ?? { add: 0, del: 0, binary: false };
    files.push({
      path,
      oldPath: meta.oldPath ?? stat.oldPath,
      status: meta.status,
      add: stat.add,
      del: stat.del,
      binary: stat.binary,
    });
  }
  return files;
}

// Computes swimlane coordinates and edges for the git graph.
// Returns { rows, maxLanes } where each row corresponds to either the virtual
// uncommitted node (index 0, if included) or a commit.
export function layoutGraph(commits, { includeUncommitted = false, headHash = null, uncommittedCount = 0 } = {}) {
  const items = [];
  if (includeUncommitted) {
    const resolvedHead = headHash || commits.find(c => c.isHead)?.hash || commits[0]?.hash || null;
    items.push({
      id: UNCOMMITTED_ID,
      isUncommitted: true,
      uncommittedCount,
      hash: UNCOMMITTED_ID,
      parents: resolvedHead ? [resolvedHead] : [],
      isMerge: false,
      refs: [],
    });
  }
  for (const commit of commits) {
    items.push({ ...commit, id: commit.hash, isUncommitted: false });
  }

  const lanes = []; // Array of null | { hash: string, color: number }
  let nextColor = 0;
  let maxLanes = 1;
  const rows = [];

  for (const item of items) {
    // 1. Find all lanes currently expecting this commit.
    const matching = [];
    for (let i = 0; i < lanes.length; i++) {
      if (lanes[i] && lanes[i].hash === item.hash) matching.push(i);
    }

    let col;
    let color;
    let topConnected = false;
    const mergeIn = [];

    if (matching.length > 0) {
      col = matching[0];
      color = lanes[col].color;
      topConnected = true;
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

    // 2. Pass-through lanes (occupied lanes other than col).
    const passThrough = [];
    for (let i = 0; i < lanes.length; i++) {
      if (i !== col && lanes[i]) {
        passThrough.push({ col: i, color: lanes[i].color });
      }
    }

    // 3. Connect outgoing edges to parents.
    let bottomConnected = false;
    const branchOut = [];
    const parents = item.parents ?? [];

    if (parents.length === 0) {
      lanes[col] = null;
    } else {
      // First parent: continue straight down unless another lane already tracks it.
      const p0 = parents[0];
      const existing0 = lanes.findIndex((l, idx) => idx !== col && l && l.hash === p0);
      if (existing0 >= 0) {
        branchOut.push({ fromCol: col, toCol: existing0, color });
        lanes[col] = null;
      } else {
        const nextLaneColor = item.isUncommitted ? nextColor++ : color;
        lanes[col] = { hash: p0, color: nextLaneColor };
        bottomConnected = true;
      }

      // Additional parents (merge commits).
      for (let p = 1; p < parents.length; p++) {
        const pk = parents[p];
        const existing = lanes.findIndex(l => l && l.hash === pk);
        if (existing >= 0) {
          branchOut.push({ fromCol: col, toCol: existing, color: lanes[existing].color });
        } else {
          const free = lanes.indexOf(null);
          const newCol = free >= 0 ? free : lanes.length;
          const newColor = nextColor++;
          lanes[newCol] = { hash: pk, color: newColor };
          branchOut.push({ fromCol: col, toCol: newCol, color: newColor });
        }
      }
    }

    // Compute active width for this row before trimming trailing nulls.
    let rowMaxCol = col;
    for (const pt of passThrough) if (pt.col > rowMaxCol) rowMaxCol = pt.col;
    for (const mi of mergeIn) if (mi.fromCol > rowMaxCol) rowMaxCol = mi.fromCol;
    for (const bo of branchOut) if (bo.toCol > rowMaxCol) rowMaxCol = bo.toCol;
    const laneCount = rowMaxCol + 1;
    if (laneCount > maxLanes) maxLanes = laneCount;

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();

    rows.push({
      ...item,
      graph: {
        col,
        color,
        laneCount,
        topConnected,
        bottomConnected,
        passThrough,
        mergeIn,
        branchOut,
      },
    });
  }

  return { rows, maxLanes };
}

export function formatRelativeTime(timestamp, lang = "ru", nowSec = Math.floor(Date.now() / 1000)) {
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
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yy = String(date.getFullYear()).slice(-2);
  return `${dd}.${mm}.${yy}`;
}
