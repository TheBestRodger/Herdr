// Unified Node.js helper for local quotas, chat history, consensus tallying and fast directory listing.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const { homedir } = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { fileURLToPath } = require("node:url");
const { tally } = require("./consensus-rules.js");

const windows = process.platform === "win32";
const maxBuffer = 1024 * 1024;
const stepTimeout = 18000;
const readerDeadline = 24000;
const activeChildren = new Set();

function trackChild(child) {
  activeChildren.add(child);
  const untrack = () => activeChildren.delete(child);
  child.once("exit", untrack);
  child.once("close", untrack);
  child.once("error", untrack);
  return child;
}

function runFile(command, args, timeout = stepTimeout) {
  return new Promise((resolve, reject) => {
    const child = trackChild(spawn(command, args, {
      cwd: homedir(),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    }));
    const outChunks = [], errChunks = [];
    let bytes = 0, finished = false;
    const timer = setTimeout(() => finish(null, new Error("timeout")), timeout);
    function finish(value, error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(outChunks).toString("utf8");
      const stderr = Buffer.concat(errChunks).toString("utf8");
      if (error) {
        try { child.kill(); } catch {}
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
      } else {
        resolve({ stdout, stderr });
      }
    }
    const collect = (chunks, chunk) => {
      if (finished) return;
      bytes += chunk.length;
      if (bytes > maxBuffer) { finish(null, new Error("maxBuffer")); return; }
      chunks.push(chunk);
    };
    child.stdout.on("data", chunk => collect(outChunks, chunk));
    child.stderr.on("data", chunk => collect(errChunks, chunk));
    child.once("error", err => finish(null, err));
    child.once("close", code => {
      if (code === 0) finish(true);
      else finish(null, Object.assign(new Error("exit " + code), { code }));
    });
  });
}

function client(name) {
  if (!windows) return name;
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  if (name === "claude") dirs.push(path.join(homedir(), ".local", "bin"));
  if (name === "agy" && process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, "agy", "bin"));
  if (name === "codex" && process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, "npm"));
  for (const dir of dirs) {
    const native = path.join(dir, name + ".exe");
    if (fs.existsSync(native)) return native;
    if (name === "codex" && fs.existsSync(path.join(dir, "codex.cmd"))) {
      const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
      const vendor = path.join(dir, "node_modules", "@openai", "codex", "node_modules",
        "@openai", "codex-win32-" + process.arch, "vendor", arch + "-pc-windows-msvc");
      for (const sub of ["bin", "codex"]) {
        const exe = path.join(vendor, sub, "codex.exe");
        if (fs.existsSync(exe)) return exe;
      }
    }
  }
  return name + ".exe";
}

function exchange(name, args, first, receive, timeout = stepTimeout) {
  return new Promise((resolve, reject) => {
    const child = trackChild(spawn(client(name), args, { cwd: homedir(), windowsHide: true, stdio: ["pipe", "pipe", "ignore"] }));
    const output = createInterface({ input: child.stdout });
    let finished = false;
    const timer = setTimeout(() => finish(null, new Error("timeout")), timeout);
    function finish(value, error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      output.close();
      try { child.stdin.end(); } catch {}
      if (error) {
        try { child.kill(); } catch {}
      } else {
        const stop = setTimeout(() => { try { child.kill(); } catch {} }, 500);
        stop.unref();
        child.once("close", () => clearTimeout(stop));
      }
      if (error) reject(error); else resolve(value);
    }
    const send = message => child.stdin.write(JSON.stringify(message) + "\n");
    child.once("error", err => finish(null, err));
    child.stdin.on("error", err => finish(null, err));
    child.once("close", () => finish(null, new Error("closed")));
    output.on("line", line => {
      if (finished) return;
      let message;
      try { message = JSON.parse(line); } catch { return; }
      try { receive(message, send, finish); } catch (error) { finish(null, error); }
    });
    try { send(first); } catch (error) { finish(null, error); }
  });
}

function windowsResult(rows) {
  const valid = rows.filter(row => Number.isFinite(row.left) && row.left >= 0 && row.left <= 100);
  return valid.length ? { state: "ok", rows: valid } : { state: "unknown" };
}

const remaining = used => Number.isFinite(used) ? Math.max(0, 100 - used) : null;

async function quotaCodex() {
  const first = { id: 1, method: "initialize", params: { clientInfo: { name: "herdr_quota", version: "1" } } };
  const result = await exchange("codex", ["app-server", "--listen", "stdio://"], first, (msg, send, finish) => {
    if (msg.id === 1 && msg.result) {
      send({ method: "initialized" });
      send({ id: 2, method: "account/rateLimits/read", params: { excludeResetCreditDetails: true } });
    } else if (msg.id === 2 && msg.result) {
      finish(msg.result);
    } else if (msg.error && (msg.id === 1 || msg.id === 2)) {
      finish(null, new Error(/not logged in|not authenticated|requires.*sign.in/i.test(msg.error.message) ? "signin" : "unavailable"));
    }
  });
  const main = result.rateLimits;
  const buckets = Object.entries(result.rateLimitsByLimitId || {});
  const rows = [];
  function add(bucket, group) {
    for (const win of [bucket?.primary, bucket?.secondary]) {
      if (win) rows.push({ group, minutes: win.windowDurationMins, left: remaining(win.usedPercent), reset: win.resetsAt });
    }
  }
  add(main, "");
  for (const [id, bucket] of buckets) {
    if (!bucket || (main && id === (main.limitId || "codex") && rows.length)) continue;
    add(bucket, bucket.limitName || id);
  }
  return windowsResult(rows);
}

async function quotaAgy() {
  const command = client("agy");
  if (windows && !fs.existsSync(command)) return { state: "missing" };
  const args = ["usage", "--json"];
  const { stdout } = windows
    ? await runFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File",
        path.join(__dirname, "start-agent.ps1"), "agy", command, ...args])
    : await runFile(command, args);
  const groups = JSON.parse(stdout).command?.data?.groups || [];
  const rows = [];
  for (const group of groups) {
    for (const bucket of group.buckets || []) {
      const minutes = { weekly: 10080, "5h": 300 }[bucket.window];
      rows.push({ group: group.name, minutes, label: minutes ? undefined : bucket.name,
        left: Number.isFinite(bucket.remaining_fraction) ? bucket.remaining_fraction * 100 : null,
        reset: Date.parse(bucket.reset_time) / 1000 });
    }
  }
  return windowsResult(rows);
}

async function quotaClaude() {
  let status;
  try { status = (await runFile(client("claude"), ["auth", "status"], 8000)).stdout; }
  catch (error) { if (!error.stdout) throw error; status = error.stdout; }
  const auth = JSON.parse(status);
  if (auth.loggedIn === false) return { state: "signin" };
  if (auth.authMethod === "api_key" || auth.authMethod === "apiKey") return { state: "api" };
  const first = { type: "control_request", request_id: "limits", request: { subtype: "get_usage", skip_behaviors: true } };
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--no-session-persistence", "--tools", "", "--strict-mcp-config", "--setting-sources", "user", "--settings", '{"disableAllHooks":true}'];
  const result = await exchange("claude", args, first, (msg, _send, finish) => {
    if (msg.type !== "control_response" || msg.response?.request_id !== "limits") return;
    if (msg.response.subtype === "success") finish(msg.response.response);
    else finish(null, new Error("unavailable"));
  }, 16000);
  const limits = result?.rate_limits || {};
  const rows = [];
  function add(win, minutes, group = "") {
    if (win) rows.push({ group, minutes, left: remaining(win.utilization), reset: Date.parse(win.resets_at) / 1000 });
  }
  add(limits.five_hour, 300);
  add(limits.seven_day, 10080);
  for (const key of ["opus", "sonnet", "oauth_apps"]) add(limits["seven_day_" + key], 10080, key.replace("_", " "));
  for (const win of limits.model_scoped || []) add(win, 10080, win.display_name);
  return windowsResult(rows);
}

async function readWindowsDeepSeekKey() {
  const keyFile = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "HerdrCustoms", "DeepSeek", "api-key.dpapi");
  if (keyFile && fs.existsSync(keyFile)) {
    const script = [
      "$ErrorActionPreference='Stop'",
      "$f = Join-Path $env:LOCALAPPDATA 'HerdrCustoms\\DeepSeek\\api-key.dpapi'",
      "$s = ConvertTo-SecureString -String ([IO.File]::ReadAllText($f))",
      "try { [Console]::Out.Write([Net.NetworkCredential]::new('', $s).Password) } finally { $s.Dispose() }",
    ].join("; ");
    const { stdout } = await runFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], 8000);
    return stdout.trim();
  }
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY.trim();
  const { stdout } = await runFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
    "[Console]::Out.Write([Environment]::GetEnvironmentVariable('DEEPSEEK_API_KEY','User') ?? '')"], 8000).catch(() => ({ stdout: "" }));
  return stdout.trim();
}

async function quotaDeepseek() {
  const key = windows ? await readWindowsDeepSeekKey() : (process.env.DEEPSEEK_API_KEY || "").trim();
  if (!key) return { state: "key" };
  const response = await fetch("https://api.deepseek.com/user/balance", {
    headers: { Authorization: "Bearer " + key }, redirect: "error", signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) return { state: response.status === 401 ? "badKey" : "unknown" };
  const balance = await response.json();
  const balances = (balance.balance_infos || []).filter(info => /^[A-Z]{3}$/.test(info.currency) &&
    info.total_balance != null && String(info.total_balance).trim() && Number.isFinite(Number(info.total_balance)))
    .map(info => ({ currency: info.currency, amount: String(info.total_balance) }));
  return balances.length ? { state: "ok", balances } : { state: "unknown" };
}

async function readOneQuota(readers, id) {
  let timer;
  try {
    if (!Object.hasOwn(readers, id)) return { state: "unknown" };
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), readerDeadline);
      timer.unref();
    });
    return await Promise.race([readers[id](), timeout]);
  } catch (error) {
    if (error.message === "timeout") return { state: "timeout" };
    const state = error.code === "ENOENT" ? "missing" : error.message === "signin" ? "signin" : "unknown";
    return { state };
  } finally {
    clearTimeout(timer);
  }
}

async function cleanupChildren() {
  if (!activeChildren.size) return;
  await new Promise(resolve => {
    const timer = setTimeout(resolve, 300);
    timer.unref();
    const check = () => {
      if (!activeChildren.size) { clearTimeout(timer); resolve(); }
    };
    for (const child of activeChildren) {
      child.once("exit", check);
      child.once("close", check);
    }
  });
  for (const child of activeChildren) {
    try { child.kill(); } catch {}
  }
}

async function runQuota(args) {
  const readers = { codex: quotaCodex, agy: quotaAgy, claude: quotaClaude, deepseek: quotaDeepseek };
  const target = args[0];
  let result;
  if (target === "all") {
    const requested = args.slice(1).filter(id => Object.hasOwn(readers, id));
    const ids = requested.length ? requested : Object.keys(readers);
    const entries = await Promise.all(ids.map(async id => [id, await readOneQuota(readers, id)]));
    result = Object.fromEntries(entries);
  } else {
    result = await readOneQuota(readers, target);
  }
  await new Promise(resolve => process.stdout.write(JSON.stringify(result) + "\n", resolve));
  await cleanupChildren();
  process.exit(0);
}

// --- History reader ---
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const clean = value => String(value || "").replace(/[\s\x00-\x1f]+/g, " ").trim().slice(0, 120);
const dirEntries = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [];

function clientDirs() {
  const home = homedir(), env = process.env;
  return {
    codex: env.CODEX_HOME || path.join(home, ".codex"),
    agy: path.join(home, ".gemini", "antigravity-cli"),
    claude: env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"),
    deepseek: windows
      ? path.join(env.LOCALAPPDATA, "HerdrCustoms", "DeepSeek", "client")
      : path.join(env.XDG_STATE_HOME || path.join(home, ".local", "state"), "herdr-customs", "deepseek"),
  };
}

function query(file, sql) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare(typeof sql === "function" ? sql(db) : sql).all(); }
  finally { db.close(); }
}

function historyCodex(dir, add) {
  const file = dirEntries(dir).map(entry => entry.name).filter(name => /^state_\d+\.sqlite$/.test(name))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0];
  if (!file) return;
  const rows = query(path.join(dir, file), db => {
    const fields = new Set(db.prepare("PRAGMA table_info(threads)").all().map(row => row.name));
    const label = fields.has("name") ? "coalesce(nullif(name, ''), title)" : "title";
    const hint = fields.has("first_user_message") ? "substr(first_user_message, 1, 2048)" : "NULL";
    return `SELECT id, cwd, updated_at, rollout_path, substr(${label}, 1, 180) AS label,
      CASE WHEN cwd LIKE '%ssh-workspaces%' THEN ${hint} END AS initial
      FROM threads WHERE archived = 0 AND source IN ('cli', 'vscode')`;
  });
  for (const row of rows) {
    if (!row.rollout_path || !(fs.existsSync(row.rollout_path) || fs.existsSync(row.rollout_path + ".zst"))) continue;
    const hint = /The project is on the SSH server: (\{[^\r\n]+?\})\. Treat the target/.exec(row.initial);
    let ssh;
    if (hint && /[\\/]ssh-workspaces[\\/]/.test(row.cwd)) {
      try {
        const { target, directory } = JSON.parse(hint[1]);
        if (typeof target === "string" && typeof directory === "string") ssh = { target, folder: directory };
      } catch {}
    }
    add(row.id, row.cwd, row.label, row.updated_at * 1000, ssh);
  }
}

async function historyLines(dir, visit) {
  const file = path.join(dir, "history.jsonl");
  if (!fs.existsSync(file)) return;
  const lines = createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (row) visit(row);
  }
}

async function historyAgy(dir, add) {
  const index = path.join(dir, "conversation_summaries.db");
  const conversations = new Map();
  await historyLines(dir, row => {
    if (row.conversationId && row.workspace && !conversations.has(row.conversationId)) {
      conversations.set(row.conversationId, { folder: row.workspace, title: clean(row.display) });
    }
  });
  if (!fs.existsSync(index)) {
    for (const [id, { folder, title }] of conversations) {
      const file = path.join(dir, "conversations", id + ".db");
      if (uuid.test(id) && fs.existsSync(file)) add(id, folder, title, fs.statSync(file).mtimeMs);
    }
    return;
  }
  const rows = query(index, `
    SELECT conversation_id AS id, workspace_uris, title, unixepoch(last_modified_time) AS updated
    FROM conversation_summaries WHERE step_count > 0 AND coalesce(parent_conversation_id, '') = ''`);
  for (const row of rows) {
    const entry = conversations.get(row.id);
    let folder = entry?.folder;
    try { folder = fileURLToPath(JSON.parse(row.workspace_uris)[0]); } catch {}
    if (uuid.test(row.id) && fs.existsSync(path.join(dir, "conversations", row.id + ".db"))) {
      add(row.id, folder, row.title || entry?.title, row.updated * 1000);
    }
  }
}

function transcriptFolder(file, id) {
  const buffer = Buffer.alloc(65536);
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.readSync(fd, buffer);
    for (const line of buffer.toString("utf8", 0, size).split("\n")) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (row?.sessionId === id && row.cwd && !row.isSidechain) return row.cwd;
    }
  } finally { fs.closeSync(fd); }
}

async function historyClaude(dir, add) {
  const projects = path.join(dir, "projects");
  const transcripts = new Map();
  for (const project of dirEntries(projects)) {
    if (!project.isDirectory()) continue;
    for (const file of dirEntries(path.join(projects, project.name))) {
      const id = file.name.slice(0, -6);
      if (file.isFile() && file.name.endsWith(".jsonl") && uuid.test(id)) {
        transcripts.set(id, path.join(projects, project.name, file.name));
      }
    }
  }
  if (!transcripts.size) return;
  const sessions = new Map();
  await historyLines(dir, ({ sessionId, display, project, timestamp }) => {
    if (!transcripts.has(sessionId) || !project) return;
    const entry = sessions.get(sessionId) || { project };
    if (!entry.title && typeof display === "string" && !display.startsWith("/")) entry.title = clean(display);
    entry.updated = timestamp;
    sessions.set(sessionId, entry);
  });
  for (const [id, file] of transcripts) {
    const session = sessions.get(id);
    if (session) add(id, session.project, session.title, session.updated);
    else {
      try { add(id, transcriptFolder(file, id), "", fs.statSync(file).mtimeMs); } catch {}
    }
  }
}

async function readHistory(dirs = clientDirs()) {
  const chats = [], failed = [];
  for (const [agent, read] of Object.entries({ codex: historyCodex, agy: historyAgy, claude: historyClaude, deepseek: historyClaude })) {
    try {
      await read(dirs[agent], (id, folder, title, updated, ssh) => {
        if (!uuid.test(id) || typeof folder !== "string" || !path.isAbsolute(folder) || folder.includes("\0")) return;
        if (windows) folder = folder.replace(/^\\\\\?\\([A-Za-z]:\\)/, "$1");
        chats.push({ agent, id, folder, title: clean(title), updated: Number(updated) || 0, ssh });
      });
    } catch { failed.push(agent); }
  }
  return { chats: chats.sort((a, b) => b.updated - a.updated), failed };
}

// --- Fast directory listing (NUL-framed, avoids PowerShell startup on Windows) ---
function listDirs(folders) {
  let out = "";
  for (const folder of folders) {
    try {
      const stat = fs.statSync(folder);
      if (!stat.isDirectory()) { out += "-\0"; continue; }
      const entries = fs.readdirSync(folder, { withFileTypes: true });
      let count = 0;
      for (const entry of entries) {
        if (entry.name === ".git") continue;
        let isDir = entry.isDirectory();
        if (entry.isSymbolicLink()) {
          try { isDir = fs.statSync(path.join(folder, entry.name)).isDirectory(); }
          catch { isDir = false; }
        }
        out += (isDir ? "d" : "f") + entry.name + "\0";
        if (++count >= 501) break;
      }
      out += ".\0";
    } catch (error) {
      if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) out += "-\0";
      else out += "!" + (error?.message || "Cannot list this folder") + "\0";
    }
  }
  process.stdout.write(out);
}

module.exports = { readHistory, tally };

if (require.main === module) {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === "quota") {
    runQuota(rest);
  } else if (mode === "history") {
    readHistory().then(result => process.stdout.write(JSON.stringify(result)));
  } else if (mode === "tally") {
    try {
      console.log(JSON.stringify(tally(...rest)));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  } else if (mode === "list") {
    listDirs(rest);
  } else {
    console.error("Usage: node-helper.cjs <quota|history|tally|list> [...]");
    process.exitCode = 1;
  }
}
