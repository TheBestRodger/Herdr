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

function parseDeepSeekModels(payload) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const seen = new Set();
  const models = [];
  for (const row of rows) {
    const id = typeof row?.id === "string" ? row.id.trim().toLowerCase() : "";
    if (!id || id.length > 64 || !/^deepseek-[0-9a-z]+(?:[.-][0-9a-z]+)*$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const rawName = typeof row?.name === "string" ? row.name.trim()
      : typeof row?.version === "string" ? row.version.trim() : "";
    const name = rawName && /^[A-Za-z0-9 ._/+()-]{1,64}$/.test(rawName) ? rawName : undefined;
    const contextWindow = Number.isSafeInteger(row?.context_window) && row.context_window > 0
      ? row.context_window : undefined;
    models.push({ id, ...(name ? { name } : {}), ...(contextWindow ? { contextWindow } : {}) });
  }
  return models;
}

async function modelsDeepSeek() {
  const key = windows ? await readWindowsDeepSeekKey() : (process.env.DEEPSEEK_API_KEY || "").trim();
  if (!key) return { state: "key" };
  const response = await fetch("https://api.deepseek.com/models", {
    headers: { Authorization: "Bearer " + key }, redirect: "error", signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) return { state: response.status === 401 ? "badKey" : "unknown" };
  const payload = await response.json();
  return { state: "ok", models: parseDeepSeekModels(payload) };
}

async function runModels(args) {
  const target = args[0];
  let result;
  try {
    result = target === "deepseek" ? await modelsDeepSeek() : { state: "unknown" };
  } catch (error) {
    result = { state: error?.name === "TimeoutError" ? "timeout" : "unknown" };
  }
  await new Promise(resolve => process.stdout.write(JSON.stringify(result) + "\n", resolve));
  await cleanupChildren();
  process.exit(0);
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

// --- Subagent discovery and activity log readers (Codex & AGY) ---
const normalizeLocalPath = folder => {
  if (typeof folder !== "string" || !folder || folder.includes("\0")) return "";
  return windows ? folder.replace(/^\\\\\?\\([A-Za-z]:\\)/, "$1") : folder;
};

function latestCodexStateFile(dir) {
  return dirEntries(dir).map(entry => entry.name).filter(name => /^state_\d+\.sqlite$/.test(name))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0] || null;
}

function isCodexLockHeld(lockPath, verifyOsLock) {
  if (!verifyOsLock) return true;
  let fd;
  try {
    fd = fs.openSync(lockPath, "r");
    fs.readSync(fd, Buffer.alloc(1), 0, 1, 0);
    return false;
  } catch (error) {
    return error?.code === "EBUSY" || error?.code === "EACCES" || error?.code === "EPERM";
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

function readTailText(filePath, maxBytes) {
  if (!filePath || !fs.existsSync(filePath)) return "";
  const stat = fs.statSync(filePath);
  if (stat.size <= 0) return "";
  const len = Math.min(maxBytes, stat.size);
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(filePath, "r");
  try { fs.readSync(fd, buf, 0, len, Math.max(0, stat.size - len)); }
  finally { fs.closeSync(fd); }
  let text = buf.toString("utf8");
  if (stat.size > len) {
    const firstNl = text.indexOf("\n");
    if (firstNl >= 0) text = text.slice(firstNl + 1);
  }
  return text;
}

function codexRolloutStatus(rolloutPath) {
  try {
    const text = readTailText(rolloutPath, 32768);
    if (!text) return "working";
    const lines = text.trim().split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      let row;
      try { row = JSON.parse(lines[i]); } catch { continue; }
      if (!row || typeof row !== "object") continue;
      if (row.type === "event_msg") {
        const pt = row.payload?.type;
        if (pt === "task_complete" || pt === "turn_aborted") return "idle";
        if (pt === "exec_approval_request" || pt === "apply_patch_approval_request" || pt === "request_user_input") return "blocked";
        if (pt === "task_started" || pt === "agent_reasoning" || pt === "item_started" || pt === "item_completed") return "working";
      } else if (row.type === "response_item") {
        return "working";
      }
    }
  } catch {}
  return "working";
}

function codexSubagentLabel(nickname, agentPath, role, name, id) {
  const leaf = typeof agentPath === "string"
    ? agentPath.split("/").filter(Boolean).filter(part => part !== "root").at(-1) || ""
    : "";
  const nick = clean(nickname || "");
  const cleanLeaf = clean(leaf);
  const cleanRole = clean(role || "");
  if (nick && cleanLeaf && cleanLeaf.toLowerCase() !== nick.toLowerCase()) return `${nick} · ${cleanLeaf}`;
  if (nick && cleanRole && cleanRole.toLowerCase() !== nick.toLowerCase()) return `${nick} · ${cleanRole}`;
  return nick || cleanLeaf || cleanRole || clean(name || "") || id.slice(-8);
}

function extractReceipt(text) {
  if (typeof text !== "string" || !text) return null;
  const match = /^Herdr:\s+(herdr-ctx-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)?)/.exec(text.trimStart());
  return match ? match[1] : null;
}

function parseCodexSpawn(source) {
  if (typeof source !== "string" || !source.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(source);
    const spawn = parsed?.subagent?.thread_spawn;
    if (spawn && typeof spawn === "object") return spawn;
  } catch {}
  return null;
}

function subagentsCodex(dir, { verifyLocks = windows, now = Date.now() } = {}) {
  const file = latestCodexStateFile(dir);
  if (!file) return { roots: [], subagents: [] };
  const lockDir = path.join(dir, "thread-writer-locks");
  const hasLockDir = fs.existsSync(lockDir);
  const liveLockIds = new Set();
  if (hasLockDir) {
    for (const entry of dirEntries(lockDir)) {
      if (!entry.isFile() || !entry.name.endsWith(".lock") || entry.name.startsWith(".")) continue;
      const id = entry.name.slice(0, -5);
      if (!uuid.test(id)) continue;
      if (isCodexLockHeld(path.join(lockDir, entry.name), verifyLocks)) liveLockIds.add(id);
    }
  }
  const dbPath = path.join(dir, file);
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  let rows = [];
  const edgeParents = new Map();
  try {
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
    if (!tables.has("threads")) return { roots: [], subagents: [] };
    const fields = new Set(db.prepare("PRAGMA table_info(threads)").all().map(r => r.name));
    const col = (name, fallback = "NULL") => fields.has(name) ? name : `${fallback} AS ${name}`;
    const updatedExpr = fields.has("updated_at_ms") ? "coalesce(updated_at_ms, updated_at * 1000)" : "updated_at * 1000";
    const createdExpr = fields.has("created_at_ms") ? "coalesce(created_at_ms, created_at * 1000)"
      : fields.has("created_at") ? "created_at * 1000" : "0";
    const firstMsgExpr = fields.has("first_user_message") ? "substr(first_user_message, 1, 256)" : "NULL";
    const sqlBase = `SELECT id, cwd, source, ${updatedExpr} AS updated_ms, ${createdExpr} AS created_ms,
      ${col("name")}, substr(${col("title", "''")}, 1, 256) AS title, ${firstMsgExpr} AS first_msg,
      ${col("agent_nickname")}, ${col("agent_role")}, ${col("agent_path")}, ${col("rollout_path")}
      FROM threads WHERE archived = 0`;
    if (hasLockDir) {
      if (!liveLockIds.size) return { roots: [], subagents: [] };
      const ids = [...liveLockIds];
      const placeholders = ids.map(() => "?").join(",");
      rows = db.prepare(`${sqlBase} AND id IN (${placeholders})`).all(...ids);
      const seen = new Set(rows.map(r => r.id));
      const missingParents = new Set();
      for (const row of rows) {
        const pid = parseCodexSpawn(row.source)?.parent_thread_id;
        if (pid && uuid.test(pid) && !seen.has(pid)) missingParents.add(pid);
      }
      if (missingParents.size) {
        const extra = [...missingParents];
        const ph = extra.map(() => "?").join(",");
        rows.push(...db.prepare(`${sqlBase} AND id IN (${ph})`).all(...extra));
      }
    } else {
      const cutoffSec = Math.floor((now - 10 * 60 * 1000) / 1000);
      rows = db.prepare(`${sqlBase} AND updated_at >= ? ORDER BY updated_at DESC LIMIT 200`).all(cutoffSec);
    }
    if (tables.has("thread_spawn_edges") && rows.length) {
      const ids = rows.map(r => r.id);
      const placeholders = ids.map(() => "?").join(",");
      const edges = db.prepare(`SELECT parent_thread_id, child_thread_id FROM thread_spawn_edges WHERE child_thread_id IN (${placeholders})`).all(...ids);
      for (const edge of edges) {
        if (uuid.test(edge.parent_thread_id) && uuid.test(edge.child_thread_id)) {
          edgeParents.set(edge.child_thread_id, edge.parent_thread_id);
        }
      }
    }
  } finally {
    db.close();
  }

  const roots = [], subagents = [];
  for (const row of rows) {
    if (!uuid.test(row.id)) continue;
    const cwd = normalizeLocalPath(row.cwd);
    const createdAt = Number(row.created_ms) || 0;
    const updatedAt = Number(row.updated_ms) || 0;
    const spawn = parseCodexSpawn(row.source);
    const parentId = (spawn && uuid.test(spawn.parent_thread_id) ? spawn.parent_thread_id : null)
      || edgeParents.get(row.id) || null;
    if (parentId) {
      const status = codexRolloutStatus(row.rollout_path);
      if (!hasLockDir && status === "idle") continue;
      const nickname = row.agent_nickname || spawn?.agent_nickname || "";
      const role = row.agent_role || spawn?.agent_role || "";
      const agentPath = row.agent_path || spawn?.agent_path || "";
      subagents.push({
        id: row.id,
        parentId,
        depth: Number(spawn?.depth) || 1,
        name: codexSubagentLabel(nickname, agentPath, role, row.name, row.id),
        nickname: clean(nickname),
        role: clean(role),
        agentPath: clean(agentPath),
        title: clean(row.name || ""),
        cwd,
        status,
        createdAt,
        updatedAt,
      });
    } else if (row.source === "cli" || row.source === "vscode") {
      roots.push({
        id: row.id,
        cwd,
        name: clean(row.name || ""),
        title: clean(row.title || ""),
        receipt: extractReceipt(row.first_msg) || extractReceipt(row.title),
        createdAt,
        updatedAt,
      });
    }
  }
  subagents.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return { roots, subagents };
}

function agyFolderFromUris(raw) {
  if (typeof raw !== "string" || !raw) return "";
  try {
    const uris = JSON.parse(raw);
    if (Array.isArray(uris) && typeof uris[0] === "string") return normalizeLocalPath(fileURLToPath(uris[0]));
  } catch {}
  return "";
}

function agyStatus(row) {
  if (row.has_waiting_steps) return "blocked";
  if (row.status === "CASCADE_RUN_STATUS_RUNNING" || row.not_fully_idle) return "working";
  return "idle";
}

function agySubagentLabel(agentName, title, id) {
  const role = clean(agentName || "");
  const cleanTitle = clean(title || "");
  if (role && cleanTitle && !cleanTitle.toLowerCase().includes(role.toLowerCase())) return `${role} · ${cleanTitle}`;
  return cleanTitle || role || id.slice(-8);
}

function subagentsAgy(dir, { now = Date.now() } = {}) {
  const index = path.join(dir, "conversation_summaries.db");
  if (!fs.existsSync(index)) return { roots: [], subagents: [] };
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(index, { readOnly: true });
  let rows = [];
  try {
    const fields = new Set(db.prepare("PRAGMA table_info(conversation_summaries)").all().map(r => r.name));
    if (!fields.has("conversation_id")) return { roots: [], subagents: [] };
    const col = (name, fallback = "NULL") => fields.has(name) ? name : `${fallback} AS ${name}`;
    const killedFilter = fields.has("killed") ? "coalesce(killed, 0) = 0" : "1 = 1";
    rows = db.prepare(`
      SELECT conversation_id AS id, ${col("parent_conversation_id", "''")} AS parent_id,
        ${col("spawner_conversation_id", "''")} AS spawner_id,
        ${col("nesting_depth", "0")} AS nesting_depth,
        ${col("agent_name", "''")} AS agent_name,
        substr(${col("title", "''")}, 1, 200) AS title,
        ${col("status", "''")} AS status,
        ${col("not_fully_idle", "0")} AS not_fully_idle,
        ${col("has_waiting_steps", "0")} AS has_waiting_steps,
        ${col("workspace_uris", "''")} AS workspace_uris,
        unixepoch(last_modified_time) * 1000 AS updated_ms
      FROM conversation_summaries
      WHERE ${killedFilter}
    `).all();
  } finally {
    db.close();
  }

  const byId = new Map();
  const childRows = [];
  for (const row of rows) {
    if (!uuid.test(row.id)) continue;
    byId.set(row.id, row);
    const parentId = (uuid.test(row.parent_id) ? row.parent_id : "")
      || (uuid.test(row.spawner_id) ? row.spawner_id : "");
    if (parentId) childRows.push({ row, parentId });
  }
  if (!childRows.length) return { roots: [], subagents: [] };

  // Include all roots that have at least one non-killed descendant, plus active/recent roots
  // so multi-tab disambiguation in the same folder stays accurate.
  const rootIds = new Set();
  for (const { parentId } of childRows) {
    let cur = parentId;
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const node = byId.get(cur);
      if (!node) break;
      const next = (uuid.test(node.parent_id) ? node.parent_id : "")
        || (uuid.test(node.spawner_id) ? node.spawner_id : "");
      if (!next) { rootIds.add(cur); break; }
      cur = next;
    }
  }
  const cutoff = now - 24 * 60 * 60 * 1000;
  for (const [id, row] of byId) {
    const hasParent = uuid.test(row.parent_id) || uuid.test(row.spawner_id);
    if (hasParent) continue;
    if (rootIds.has(id) || agyStatus(row) !== "idle" || (Number(row.updated_ms) || 0) >= cutoff) {
      rootIds.add(id);
    }
  }

  const positiveMs = value => {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : 0;
  };

  const roots = [...rootIds].map(id => byId.get(id)).filter(Boolean).map(row => ({
    id: row.id,
    cwd: agyFolderFromUris(row.workspace_uris),
    title: clean(row.title || ""),
    status: agyStatus(row),
    updatedAt: positiveMs(row.updated_ms),
  }));

  const subagents = childRows.map(({ row, parentId }) => ({
    id: row.id,
    parentId,
    depth: Number(row.nesting_depth) || 1,
    name: agySubagentLabel(row.agent_name, row.title, row.id),
    role: clean(row.agent_name || ""),
    title: clean(row.title || ""),
    cwd: agyFolderFromUris(row.workspace_uris),
    status: agyStatus(row),
    updatedAt: positiveMs(row.updated_ms),
  }));
  subagents.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  return { roots, subagents };
}

function readSubagents(dirs = clientDirs(), options = {}) {
  const result = { codex: { roots: [], subagents: [] }, agy: { roots: [], subagents: [] } };
  try { result.codex = subagentsCodex(dirs.codex, options); } catch {}
  try { result.agy = subagentsAgy(dirs.agy, options); } catch {}
  return result;
}

function trimBlock(text, limit = 900) {
  const normalized = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";
  return normalized.length > limit ? normalized.slice(0, limit).trimEnd() + "…" : normalized;
}

function formatTime(iso) {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms), two = n => String(n).padStart(2, "0");
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

function readCodexLog(dir, id) {
  const file = latestCodexStateFile(dir);
  if (!file) return { ok: false, status: "unknown", text: "" };
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(path.join(dir, file), { readOnly: true });
  let row;
  try {
    const fields = new Set(db.prepare("PRAGMA table_info(threads)").all().map(r => r.name));
    const col = name => fields.has(name) ? name : `NULL AS ${name}`;
    row = db.prepare(`SELECT ${col("rollout_path")}, ${col("agent_nickname")}, ${col("agent_role")}, ${col("agent_path")}, ${col("name")} FROM threads WHERE id = ?`).get(id);
  } finally {
    db.close();
  }
  if (!row?.rollout_path || !fs.existsSync(row.rollout_path)) {
    return { ok: false, status: "unknown", text: "" };
  }
  const status = codexRolloutStatus(row.rollout_path);
  const raw = readTailText(row.rollout_path, 262144);
  const entries = [];
  for (const line of raw.split("\n")) {
    let item;
    try { item = JSON.parse(line); } catch { continue; }
    const ts = formatTime(item.timestamp);
    const stamp = ts ? `[${ts}] ` : "";
    if (item.type === "response_item") {
      const p = item.payload || {};
      if (p.type === "agent_message") {
        const text = (p.content || []).map(c => c?.text || "").filter(Boolean).join("\n");
        const body = trimBlock(text, 1200);
        if (body) entries.push(`${stamp}TASK (${p.author || "parent"} → ${p.recipient || "agent"}):\n${body}`);
      } else if (p.type === "message" && p.role === "assistant") {
        const text = (p.content || []).map(c => c?.text || "").filter(Boolean).join("\n");
        const body = trimBlock(text, 1400);
        if (body) entries.push(`${stamp}AGENT:\n${body}`);
      } else if (p.type === "custom_tool_call" || p.type === "function_call") {
        const name = p.namespace ? `${p.namespace}.${p.name}` : (p.name || "tool");
        const argPreview = trimBlock(typeof p.input === "string" ? p.input : typeof p.arguments === "string" ? p.arguments : "", 260);
        entries.push(`${stamp}TOOL ${name}${argPreview ? `: ${argPreview.replace(/\n+/g, " ")}` : ""}`);
      }
    } else if (item.type === "event_msg") {
      const pt = item.payload?.type;
      if (pt === "task_complete") entries.push(`${stamp}STATUS: task_complete`);
      else if (pt === "turn_aborted") entries.push(`${stamp}STATUS: turn_aborted`);
    }
  }
  return { ok: true, status, text: entries.slice(-80).join("\n\n") };
}

function readAgyLog(dir, id) {
  let status = "unknown";
  const index = path.join(dir, "conversation_summaries.db");
  if (fs.existsSync(index)) {
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(index, { readOnly: true });
    try {
      const fields = new Set(db.prepare("PRAGMA table_info(conversation_summaries)").all().map(r => r.name));
      const col = (name, fb = "0") => fields.has(name) ? name : `${fb} AS ${name}`;
      const row = db.prepare(`SELECT ${col("status", "''")} AS status, ${col("not_fully_idle")} AS not_fully_idle, ${col("has_waiting_steps")} AS has_waiting_steps, ${col("killed")} AS killed FROM conversation_summaries WHERE conversation_id = ?`).get(id);
      if (row) status = row.killed ? "idle" : agyStatus(row);
    } catch {} finally { db.close(); }
  }
  const transcript = path.join(dir, "brain", id, ".system_generated", "logs", "transcript.jsonl");
  if (!fs.existsSync(transcript)) return { ok: status !== "unknown", status, text: "" };
  const raw = readTailText(transcript, 262144);
  const entries = [];
  for (const line of raw.split("\n")) {
    let step;
    try { step = JSON.parse(line); } catch { continue; }
    const ts = formatTime(step.created_at);
    const stamp = ts ? `[${ts}] ` : "";
    if (step.source === "USER" || (step.step_index === 0 && step.source === "SYSTEM")) {
      const body = trimBlock(step.content, 1200);
      if (body) entries.push(`${stamp}TASK:\n${body}`);
    } else if (step.source === "MODEL" && step.type === "PLANNER_RESPONSE") {
      const content = trimBlock(step.content, 1400);
      const calls = Array.isArray(step.tool_calls)
        ? step.tool_calls.map(c => c?.name || c?.function?.name).filter(Boolean).join(", ")
        : "";
      if (content) entries.push(`${stamp}AGENT:\n${content}`);
      else if (calls) entries.push(`${stamp}TOOLS: ${calls}`);
      else if (step.thinking) entries.push(`${stamp}THINKING:\n${trimBlock(step.thinking, 400)}`);
    } else if (step.source === "MODEL" && step.type && step.type !== "PLANNER_RESPONSE") {
      const body = trimBlock(step.content, 300);
      if (body) entries.push(`${stamp}${step.type}${step.exit_code != null ? ` (exit ${step.exit_code})` : ""}:\n${body}`);
    }
  }
  return { ok: true, status, text: entries.slice(-80).join("\n\n") };
}

function readSubagentLog(clientName, id, dirs = clientDirs()) {
  if (!uuid.test(id || "")) return { ok: false, status: "unknown", text: "" };
  try {
    if (clientName === "codex") return readCodexLog(dirs.codex, id);
    if (clientName === "agy") return readAgyLog(dirs.agy, id);
  } catch {}
  return { ok: false, status: "unknown", text: "" };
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

module.exports = { parseDeepSeekModels, readHistory, readSubagentLog, readSubagents, tally };

if (require.main === module) {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === "quota") {
    runQuota(rest);
  } else if (mode === "models") {
    runModels(rest);
  } else if (mode === "history") {
    readHistory().then(result => process.stdout.write(JSON.stringify(result)));
  } else if (mode === "subagents") {
    process.stdout.write(JSON.stringify(readSubagents()));
  } else if (mode === "subagent-log") {
    process.stdout.write(JSON.stringify(readSubagentLog(rest[0], rest[1])));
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
    console.error("Usage: node-helper.cjs <quota|models|history|subagents|subagent-log|tally|list> [...]");
    process.exitCode = 1;
  }
}
