// One local snapshot per edge of a Codex turn. No file contents, terminal
// scrollback or persistent history. Git reports names relative to the repo.
const { execFileSync } = require("node:child_process");
const { lstatSync } = require("node:fs");
const { join } = require("node:path");

const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function snapshot(folder, base) {
  const git = (...args) => execFileSync("git", [
    "--no-optional-locks", "-c", "core.fsmonitor=false", "-C", folder, ...args,
  ], {
    encoding: "utf8", windowsHide: true, timeout: 5000, maxBuffer: 2 << 20, stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
  });
  const root = git("rev-parse", "--show-toplevel").replace(/\r?\n$/, "");
  const entries = git("status", "--porcelain=v2", "--branch", "--no-ahead-behind",
    "--no-renames", "--untracked-files=all", "--ignore-submodules=all", "-z", "--", ".").split("\0");
  let branch, head;
  const paths = new Set();
  for (const entry of entries) {
    if (entry.startsWith("# branch.oid ")) head = entry.slice(13);
    if (entry.startsWith("# branch.head ")) branch = entry.slice(14);
    // v2 uses 8 fields for normal entries, 10 for conflicts. Preserve every
    // space/newline in the path. --no-renames makes each entry one path.
    if (entry.startsWith("? ") && !entry.endsWith("/")) paths.add(entry.slice(2));
    if (entry.startsWith("1 ")) paths.add(entry.replace(/^(?:[^ ]+ ){8}/, ""));
    if (entry.startsWith("u ")) paths.add(entry.replace(/^(?:[^ ]+ ){10}/, ""));
  }
  if (!branch || (!oid.test(head) && head !== "(initial)")) return null;
  // A commit can leave an entirely clean working tree at the end of a turn.
  if (base && base !== head && oid.test(head) && branch !== "(detached)") {
    const changed = base === "(initial)"
      ? git("ls-tree", "-r", "--full-name", "--name-only", "-z", head, "--", ".")
      : oid.test(base) && git("diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--ignore-submodules=all",
        "--name-only", "-z", base, head, "--", ".");
    if (changed) for (const path of changed.split("\0")) if (path) paths.add(path);
  }
  // Bound filesystem work in projects with large generated trees.
  if (paths.size > 2000) return null;
  const files = [];
  for (const path of paths) {
    // A pre-existing dirty file can change again with exactly the same Git
    // status. Moving a file to the index alone is not a new edit.
    const stat = lstatSync(join(root, path), { bigint: true, throwIfNoEntry: false });
    files.push([path, stat ? [stat.mtimeNs, stat.size, stat.mode].join("/") : "deleted"]);
  }
  return { branch, head, files };
}

if (require.main === module) {
  try { process.stdout.write(JSON.stringify(snapshot(process.argv[2], process.argv[3]))); }
  catch { process.exitCode = 1; }
}

module.exports = snapshot;
