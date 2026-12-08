import { projectExec } from "./ssh.js";

export const MATCH_LIMIT = 500;
const outputLimit = 2 * 1024 * 1024;
// Git marks each nonempty match in #123456. All other fields have coloring
// disabled, so the spans come from the same matcher that selected the line.
const mark = "\x1b[38;2;18;52;86m", reset = "\x1b[m";

// Git supplies sh and head on Windows too. An alias starts at the repository
// root, so restore the selected folder before searching. The trailer carries
// grep's exit status through the pipe and distinguishes a capped response.
const searchAlias = `!f() {
  cd "./$GIT_PREFIX" || exit 2
  { git --no-pager grep "$@"; printf '\\000exit=%s\\000' "$?"; } | head -c ${outputLimit}
}; f`;

// A comma separates filters except inside a brace alternative or character class.
function splitGlobs(value) {
  const parts = [];
  let start = 0, braces = 0, bracket = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (bracket) { if (c === "]") bracket = false; }
    else if (c === "[") bracket = true;
    else if (c === "{") braces++;
    else if (c === "}" && braces) braces--;
    else if (c === "," && !braces) { parts.push(value.slice(start, i)); start = i + 1; }
  }
  parts.push(value.slice(start));
  return parts;
}

function pathspecs(value = "", exclude = false) {
  const patterns = splitGlobs(value).map(pattern => pattern.trim()).filter(Boolean);
  if (patterns.length > 128) throw new Error("Too many file patterns");
  for (let i = 0; i < patterns.length; i++) {
    const pattern = patterns[i], brace = /\{([^{}]*,[^{}]*)\}/.exec(pattern);
    if (!brace) continue;
    const alternatives = splitGlobs(brace[1]);
    if (patterns.length + alternatives.length - 1 > 128) throw new Error("Too many file patterns");
    patterns.splice(i, 1, ...alternatives.map(part =>
      pattern.slice(0, brace.index) + part + pattern.slice(brace.index + brace[0].length)));
    i--;
  }
  return patterns.filter(Boolean).map(pattern => {
    const rooted = pattern.startsWith("./") || pattern.startsWith("/");
    let glob = pattern.replace(/^\.?\//, "");
    const folder = glob.endsWith("/");
    if (folder) glob = glob.slice(0, -1);
    if (!rooted && !glob.startsWith("**/")) glob = "**/" + glob;
    if (folder) glob += "/**";
    return (exclude ? ":(exclude,glob)" : ":(glob)") + glob;
  });
}

export function literalPattern(query) {
  return query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function grepPattern({ query, regex, wholeWord, matchCase }, pcre = true) {
  if (!regex && !wholeWord) return [...(matchCase ? [] : ["-i"]), "-F", "-e", query];
  if (!pcre) {
    return [...(matchCase ? [] : ["-i"]), ...(wholeWord ? ["-w"] : []), regex ? "-E" : "-F", "-e", query];
  }
  const expression = regex ? query : literalPattern(query);
  const pattern = wholeWord ? "(?<!\\w)(?:" + expression + ")(?!\\w)" : expression;
  return ["-P", "-e", "(*UTF)(*UCP)(*ANYCRLF)" + (matchCase ? "" : "(?i)") + pattern];
}

export function snippet(line, start, end) {
  return {
    column: start, length: end - start,
    before: (start > 22 ? "…" : "") + line.slice(Math.max(0, start - 22), start),
    matched: line.slice(start, Math.min(end, start + 90)),
    after: (end - start > 90 ? "…" : "") + line.slice(end, end + 80) + (line.length > end + 80 ? "…" : ""),
  };
}

// Git columns are one-based UTF-8 bytes. GPUI selections and JS slice use UTF-16.
function columnOffset(line, bytes) {
  let offset = 0;
  for (const char of line) {
    if (bytes <= 0) break;
    const cp = char.codePointAt(0);
    bytes -= cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
    offset += char.length;
  }
  return offset;
}

function lineMatches(decorated, byteColumn, remaining) {
  const spans = [];
  let line = "", from = 0;
  for (;;) {
    const begin = decorated.indexOf(mark, from);
    if (begin < 0) break;
    const end = decorated.indexOf(reset, begin + mark.length);
    if (end < 0) break;
    line += decorated.slice(from, begin);
    const start = line.length;
    line += decorated.slice(begin + mark.length, end);
    spans.push([start, line.length]);
    from = end + reset.length;
    if (spans.length === remaining) break;
  }
  line += decorated.slice(from).split(mark).join("").split(reset).join("");
  if (!spans.length) {
    // A zero-width expression has a column but no colored text.
    const offset = columnOffset(line, byteColumn - 1);
    spans.push([offset, offset]);
  }
  return spans.map(([start, end]) => snippet(line, start, end));
}

export async function searchProject(context, options, file = null) {
  if (!options.query || /[\r\n]/.test(options.query)) return { groups: [], count: 0, limited: false };
  const paths = file === null
    ? [...pathspecs(options.include), ...pathspecs(options.exclude, true), ":(exclude,glob)**/.git/**", ":(exclude,glob)**/node_modules/**"]
    : [":(literal)" + file];
  const baseArgs = [
    "--no-optional-locks", "-c", "core.fsmonitor=false",
    "-c", "alias.herdr-search=" + searchAlias,
    "-c", "color.grep.matchSelected=#123456", "-c", "color.grep.selected=",
    "-c", "color.grep.filename=", "-c", "color.grep.lineNumber=", "-c", "color.grep.column=", "-c", "color.grep.separator=",
    "herdr-search", "--no-index", ...(file === null ? ["--exclude-standard"] : []), "--no-full-name", "--no-heading", "--no-break",
    "--no-textconv", "--color=always", "-I", "-H", "-n", "--column", "-z",
  ];
  const execSearch = async pcre => {
    const args = [...baseArgs, ...grepPattern(options, pcre), "--", ...paths];
    let result;
    try { result = await projectExec("git", args, { cwd: context.cwd, on: context.on, timeout: 30000 }); }
    catch (error) {
      if (/ENOENT|cannot start git: program not found/i.test(String(error))) throw new Error("Install Git on the project machine to search files.");
      throw error;
    }
    if (result.code === 127) throw new Error("Install Git on the project machine to search files.");
    return result;
  };
  let result = await execSearch(true);
  let output = result.stdout, trailer = /\0exit=(\d+)\0$/.exec(output);
  if ((options.regex || options.wholeWord) && result.code === 0 && trailer && Number(trailer[1]) > 1 &&
      /USE_LIBPCRE|Perl-compatible/i.test(result.stderr)) {
    result = await execSearch(false);
    output = result.stdout;
    trailer = /\0exit=(\d+)\0$/.exec(output);
  }
  if (result.code !== 0 || (trailer && Number(trailer[1]) > 1)) {
    throw new Error(result.stderr.trim() || "File search failed");
  }
  const end = trailer?.index ?? output.length, groups = [];
  let count = 0, from = 0, limited = !trailer;
  while (from < end) {
    const pathEnd = output.indexOf("\0", from);
    const lineEnd = output.indexOf("\0", pathEnd + 1);
    const columnEnd = output.indexOf("\0", lineEnd + 1);
    const next = output.indexOf("\n", columnEnd + 1);
    if (pathEnd < 0 || lineEnd < 0 || columnEnd < 0 || next < 0 || next >= end) break;
    const path = output.slice(from, pathEnd), line = Number(output.slice(pathEnd + 1, lineEnd));
    const column = Number(output.slice(lineEnd + 1, columnEnd));
    const decorated = output.slice(columnEnd + 1, next).replace(/\r$/, "");
    const hits = lineMatches(decorated, column, MATCH_LIMIT + 1 - count);
    for (const hit of hits) {
      if (count === MATCH_LIMIT) { limited = true; break; }
      let group = groups.at(-1);
      if (group?.path !== path) { group = { path, hits: [] }; groups.push(group); }
      group.hits.push({ ...hit, line });
      count++;
    }
    if (limited && count === MATCH_LIMIT) break;
    from = next + 1;
  }
  return { groups, count, limited };
}

// Herdr's full-file reader stops at 1 MiB. For larger files read a bounded
// excerpt from the selected line, on the same machine that produced the hit.
// Pass the line numbers first so paths like "--help" are not intercepted by Git.
const excerptAlias = `!f() {
  cd "./$GIT_PREFIX" && test -f "./$3" && test -r "./$3" || exit 1
  sed -n "$1,$2p;$2q" "./$3" | head -c ${outputLimit}
}; f`;

export async function readSearchExcerpt(context, path, line) {
  if (!Number.isInteger(line) || line < 1) return null;
  const result = await projectExec("git", [
    "--no-optional-locks", "-c", "core.fsmonitor=false",
    "-c", "alias.herdr-excerpt=" + excerptAlias, "herdr-excerpt",
    String(line), String(line + 16), path,
  ], { cwd: context.cwd, on: context.on, timeout: 30000 });
  return result.code === 0 ? result.stdout : null;
}

export function locateHit(value, hit, firstLine) {
  let start = 0, line = firstLine;
  while (line < hit.line) {
    const newline = value.indexOf("\n", start);
    if (newline < 0) break;
    start = newline + 1;
    line++;
  }
  const newline = value.indexOf("\n", start);
  const lineEnd = newline < 0 ? value.length : newline;
  const column = start + hit.column;
  if (line === hit.line && start < value.length && column + hit.length <= lineEnd && value.startsWith(hit.matched, column)) {
    return { start: column, end: column + hit.length };
  }
  return null;
}
