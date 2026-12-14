import { tr } from "./language.js";
import { projectExec, sshLocation } from "./ssh.js";

// Keep filenames NUL-framed. Only a preview or a handoff reads file contents.
const instructions = `\\( -iname AGENTS.md -o -iname AGENTS.override.md -o -iname SKILL.md \\) \\( -type f -o -type l \\) -print0`;
export const currentFolderInstructions = "find . -maxdepth 1 " + instructions;
const walk = `find . \\( -type d \\( -name .git -o -name node_modules -o -name .venv \\) -prune \\) -o ` + instructions;

const profile = `
  base=$HOME
  codex=$CODEX_HOME
  if [ -z "$codex" ]; then codex=$base/.codex; fi
  if command -v cygpath >/dev/null 2>&1; then
    base=$(cygpath -am "$base") && codex=$(cygpath -am "$codex") || exit 1
  fi
  for path in "$base/AGENTS.md" "$base/.agents/AGENTS.md" "$codex/AGENTS.md" "$codex/AGENTS.override.md"; do
    if [ -f "$path" ]; then printf '%s\\0' "$path"; fi
  done
  set --
  for dir in "$base/.agents/skills" "$codex/skills" "$base/.claude/skills" "$base/.gemini/antigravity/skills" \\
      "$codex"/plugins/cache/*/*/*/skills "$base"/.claude/plugins/cache/*/*/*/skills; do
    if [ -d "$dir" ]; then set -- "$@" "$dir"; fi
  done
  if [ "$#" -gt 0 ]; then find -L "$@" -maxdepth 3 -type f -iname SKILL.md -print0; fi`;

// Never recurse through siblings just because the user opened a subdirectory.
const parents = `
  dir=$PWD
  if command -v cygpath >/dev/null 2>&1; then dir=$(cygpath -am "$dir") || exit 1; fi
  while [ "$dir" != "\${dir%/*}" ]; do
    dir=\${dir%/*}
    case "$dir" in ""|?:) break;; esac
    if [ -r "$dir" ]; then
      find "$dir" -maxdepth 1 \\( -iname AGENTS.md -o -iname AGENTS.override.md \\) \\( -type f -o -type l \\) -print0
    fi
    for sub in .agents/skills .codex/skills .claude/skills .agent/skills; do
      if [ -d "$dir/$sub" ]; then find "$dir/$sub" -maxdepth 3 -type f -iname SKILL.md -print0; fi
    done
  done`;

export async function instructionPaths(project, source, folder) {
  const personal = source === "user" || source === "server";
  const cwd = personal ? undefined : folder ?? project.folder;
  const root = cwd && /^(?:[a-z]:)?[/\\]+$/i.test(cwd);
  const script = personal ? profile : source === "parents" ? parents : root ? currentFolderInstructions : walk;
  const remote = project.target && source !== "user";
  // SSH already provides a POSIX shell. Git supplies one on Windows, even outside
  // repositories. A Git alias starts at the repo root, so restore the requested cwd.
  const result = remote
    ? await projectExec("sh", ["-c", script], { cwd, on: sshLocation(project.target) })
    : await projectExec("git", ["-c", 'alias.herdr-context=!f() { cd "./$GIT_PREFIX" || exit 1\n' + script + "\n}; f", "herdr-context"],
        { cwd, on: project.machine });
  // find can report unreadable subfolders after listing other, usable files.
  // Never treat a truncated final record as a path.
  const records = result.stdout.split("\0"), truncated = records.pop() !== "";
  const paths = [...new Set(records.filter(Boolean))].sort();
  const warning = result.code !== 0 || truncated
    ? result.stderr.trim() || tr("Could not list instruction files.") : "";
  if (warning && !paths.length) throw new Error(warning);
  return { paths, warning };
}
