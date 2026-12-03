// A read-only adapter for the four local clients. stdout contains only quota data.
const { spawn, execFile } = require("node:child_process");
const { existsSync } = require("node:fs");
const { homedir } = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { promisify } = require("node:util");
const execute = promisify(execFile);
const windows = process.platform === "win32";
const options = { cwd: homedir(), windowsHide: true, timeout: 24000, maxBuffer: 1024 * 1024 };

function client(name) {
  if (!windows) return name;
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  if (name === "claude") dirs.push(path.join(homedir(), ".local", "bin"));
  if (name === "agy" && process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, "agy", "bin"));
  for (const dir of dirs) {
    const native = path.join(dir, name + ".exe");
    if (existsSync(native)) return native;
    if (name === "codex" && existsSync(path.join(dir, "codex.cmd"))) {
      const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
      const vendor = path.join(dir, "node_modules", "@openai", "codex", "node_modules",
        "@openai", "codex-win32-" + process.arch, "vendor", arch + "-pc-windows-msvc");
      for (const sub of ["bin", "codex"]) {
        const exe = path.join(vendor, sub, "codex.exe");
        if (existsSync(exe)) return exe;
      }
    }
  }
  return name + ".exe";
}

// Keep stdin open until the matching reply arrives. Closing it at launch can
// stop both clients before their network reads finish. No user turn is sent.
function exchange(name, args, first, receive) {
  return new Promise((resolve, reject) => {
    const child = spawn(client(name), args, { cwd: homedir(), windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const output = createInterface({ input: child.stdout });
    let finished = false;
    const timer = setTimeout(() => finish(null, new Error("timeout")), 24000);
    function finish(value, error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      output.close();
      child.stdin.end();
      if (error) child.kill();
      else {
        const stop = setTimeout(() => child.kill(), 1000);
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
    send(first);
  });
}

function windowsResult(rows) {
  const valid = rows.filter(row => Number.isFinite(row.left) && row.left >= 0 && row.left <= 100);
  return valid.length ? { state: "ok", rows: valid } : { state: "unknown" };
}

const remaining = used => Number.isFinite(used) ? Math.max(0, 100 - used) : null;

async function codex() {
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

async function agy() {
  const { stdout } = await execute(client("agy"), ["usage", "--json"], options);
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

async function claude() {
  let status;
  try { status = (await execute(client("claude"), ["auth", "status"], options)).stdout; }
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
  });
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

async function deepseek() {
  let balance;
  if (windows) {
    const script = path.join(__dirname, "deepseek-balance.ps1");
    const result = await execute("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", script], options);
    balance = JSON.parse(result.stdout.replace(/^\uFEFF/, ""));
    if (balance.state) return balance;
  } else {
    const key = process.env.DEEPSEEK_API_KEY;
    if (!key) return { state: "key" };
    const response = await fetch("https://api.deepseek.com/user/balance", {
      headers: { Authorization: "Bearer " + key }, redirect: "error", signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) return { state: response.status === 401 ? "badKey" : "unknown" };
    balance = await response.json();
  }
  const balances = (balance.balance_infos || []).filter(info => /^[A-Z]{3}$/.test(info.currency) &&
    info.total_balance != null && String(info.total_balance).trim() && Number.isFinite(Number(info.total_balance)))
    .map(info => ({ currency: info.currency, amount: String(info.total_balance) }));
  return balances.length ? { state: "ok", balances } : { state: "unknown" };
}

async function readOne(readers, id) {
  try {
    if (!Object.hasOwn(readers, id)) return { state: "unknown" };
    return await readers[id]();
  } catch (error) {
    const state = error.code === "ENOENT" ? "missing" : error.message === "signin" ? "signin" : "unknown";
    return { state };
  }
}

async function main() {
  const readers = { codex, agy, claude, deepseek };
  const target = process.argv[2];
  let result;
  if (target === "all") {
    const requested = process.argv.slice(3).filter(id => Object.hasOwn(readers, id));
    const ids = requested.length ? requested : Object.keys(readers);
    const entries = await Promise.all(ids.map(async id => [id, await readOne(readers, id)]));
    result = Object.fromEntries(entries);
  } else {
    result = await readOne(readers, target);
  }
  process.stdout.write(JSON.stringify(result) + "\n");
}
main();
