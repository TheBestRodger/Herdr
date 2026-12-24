import { hc, run } from "herdr";
import { tr } from "./language.js";
import { cleanupAgentLaunch, prepareAgentLaunchArgs } from "./projects.js";

const invalidResponse = () => new Error(tr("Invalid response from Herdr Core."));
const closedTerminal = () => Object.assign(new Error(tr("Terminal closed. Retry to start a new session.")), { closed: true });

async function core(args) {
  const result = await hc(args);
  if (!result) throw invalidResponse();
  if (result.code !== 0) {
    if (["get", "send", "read"].includes(args[0]) && [3, 11].includes(result.code)) throw closedTerminal();
    const raw = result.stderr?.trim() || result.stdout?.trim();
    let message;
    try { message = JSON.parse(raw).error.message; } catch {}
    const error = new Error(message || raw || tr("Invalid response from Herdr Core."));
    error.code = result.code;
    throw error;
  }
  let value;
  try { value = JSON.parse(result.stdout); } catch {}
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalidResponse();
  return value;
}

// Leave space for the executable and quoting in a Windows command line.
// Windows launches using a payload file only pay for the path here.
function checkCommand(args) {
  let length = 0;
  for (const arg of args) {
    if (typeof arg !== "string" || arg.includes("\0")) throw new Error(tr("Invalid launch parameters."));
    length += arg.length + 3 + (arg.match(/["\\]/g)?.length ?? 0);
    if (length > 32_000) throw new Error(tr("The message is too long to send through Herdr Core."));
  }
}

function turnOf(record) {
  const turn = record.turn ?? 0;
  if (!Number.isSafeInteger(turn) || turn < 0) throw invalidResponse();
  return turn;
}

async function inspect(address, nonce) {
  const record = await core(["get", "--json", "--", address]);
  const report = record.status ?? {};
  const state = typeof report === "string" ? report : report.state;
  const status = record.state === "finished" ? "finished" :
    ["working", "idle", "done", "blocked", "error"].includes(state) ? state : "unknown";
  const info = { status, turn: turnOf(record) };
  // On Windows, Core first starts PowerShell, which then passes the task
  // to the CLI. Never expose the command line or mistake an earlier task for this turn.
  const argv = record.foreground?.argv;
  if (nonce && Array.isArray(argv) && argv.some(arg => typeof arg === "string" &&
      arg.startsWith("Herdr: ") && arg.endsWith("Turn key: " + nonce))) info.delivered = true;
  if (Number.isFinite(report.progress) && report.progress >= 0 && report.progress <= 100) {
    info.progress = report.progress;
  }
  if (report.msg || report.kind) info.message = report.msg || report.kind;
  const tokens = report.usage?.total_tokens ?? record.usage?.total_tokens ?? report.tokens ?? record.tokens;
  if (Number.isSafeInteger(tokens) && tokens >= 0) info.tokens = tokens;
  return info;
}

async function send(address, prompt, validate) {
  const { status } = await inspect(address);
  if (status === "finished") throw closedTerminal();
  if (status === "unknown") {
    throw new Error(tr("No agent status. Open the terminal and check that the client supports OSC 7501."));
  }
  if (status !== "idle" && status !== "done") throw new Error(tr("Agent is not ready for a follow-up."));
  // Core accepts only idle or working as --if predicates. Never override a dialog.
  const args = ["send", "--json", ...(status === "idle" ? ["--if", "idle"] : []), "--", address, prompt];
  checkCommand(args);
  validate();
  try {
    const result = await core(args);
    if (result.turn == null) throw invalidResponse();
    return { turn: turnOf(result) };
  } catch (error) {
    if (error.closed) throw error;
    // Needs target, blocked and status mismatch reject before typing.
    error.uncertain = ![7, 9, 10].includes(error.code);
    error.address = address;
    throw error;
  }
}

async function read(address, lines = 1000) {
  // Allow for a 24k-character response wrapped in a narrow terminal.
  const result = await core(["read", "--json", "--lines", String(lines), "--", address]);
  if (typeof result.text !== "string") throw invalidResponse();
  return result.text;
}

export function createTransport({ project, cwd, runId }) {
  const machine = project.machine;
  // PowerShell consumes the payload before the first status report. If startup
  // fails before the script runs, remove it only once the terminal is gone.
  const pending = new Map();
  async function release(address) {
    if (pending.has(address)) await cleanupAgentLaunch(pending.get(address));
    pending.delete(address);
  }

  async function observe(address, nonce) {
    try {
      const info = await inspect(address, nonce);
      if (info.status === "finished") await release(address);
      else if (info.status !== "unknown") pending.delete(address);
      return info;
    } catch (error) {
      if (error.closed) await release(address);
      throw error;
    }
  }

  async function launch({ id, stage, argv }, prompt, validate) {
    if (typeof runId !== "string" || !/^[a-z0-9_-]+$/i.test(runId) || !/^(lead|review-[1-9]\d?|test)$/.test(stage) ||
        !Array.isArray(argv) || !argv[0] || typeof prompt !== "string" || !prompt || prompt.includes("\0")) {
      throw new Error(tr("Invalid launch parameters."));
    }
    const name = "hr-" + runId.slice(-18).toLowerCase() + "-" + stage;
    const launchArgs = await prepareAgentLaunchArgs(id, argv, prompt, { local: !machine, receipt: runId + "." + stage });
    const hasFile = !machine && launchArgs[5] === "-LaunchFile";
    function launched(record) {
      if (!record.address || typeof record.address !== "string" || record.first_message?.sent === false) {
        throw invalidResponse();
      }
      const turn = turnOf(record);
      if (hasFile) pending.set(record.address, launchArgs);
      return { address: record.address, turn };
    }

    const args = ["run", "--bg", "--json", "--no-parent", "--name", name, "--cwd", cwd,
      ...(machine ? ["--on", machine] : []), "--", ...launchArgs];
    try {
      checkCommand(args);
      validate();
    } catch (error) {
      if (hasFile) await cleanupAgentLaunch(launchArgs);
      throw error;
    }
    try {
      return launched(await core(args));
    } catch (error) {
      // A lost response can mean a live agent. Resolve that exact name once,
      // never issue a second run or send the initial task again.
      const target = machine ? machine + "/" + name : name;
      try {
        const existing = await core(["get", "--json", "--", target]);
        if (existing.name === name) return launched(existing);
      } catch (lookup) {
        if (lookup.closed) {
          if (hasFile) await cleanupAgentLaunch(launchArgs);
          error.closed = true;
          throw error;
        }
      }
      if (hasFile) pending.set(target, launchArgs);
      error.uncertain = true;
      error.address = target;
      throw error;
    }
  }
  return {
    launch, send, inspect: observe, read,
    interrupt: address => core(["interrupt", "--json", "--", address]),
    show: address => run("terminal.peek", { terminal: address }),
  };
}
