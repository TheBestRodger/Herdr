import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { promisify } from "node:util";

// Use the real panel modules and command lines with a temporary project in place of Herdr.
registerHooks({ resolve(name, context, next) {
  if (["herdr", "gpui-kit", "gpui-base"].includes(name)) return { url: import.meta.url, shortCircuit: true };
  return next(name, context);
} });

export const host = {
  calls: [], commands: [], prefs: new Map(), paneReads: 0, terminalReads: 0,
  closedOverlays: [], focusedState: null, terminalsList: [], appHomeDir: null, homeDir: null,
  lists: new Map(),
};
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: key => host.prefs.get(key) ?? null, setItem: (key, value) => host.prefs.set(key, value),
} });
const execute = promisify(execFile);
export async function exec(program, args, { cwd, timeout = 30000 } = {}) {
  host.calls.push({ program, args });
  try {
    const request = execute(program, args, { cwd, timeout, maxBuffer: 8 << 20, windowsHide: true,
      env: { ...process.env, GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" } });
    request.child.stdin.end();
    const result = await request;
    return { code: 0, ...result };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}
export async function readTextFile(path) {
  try { return await readFile(path, "utf8"); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
export async function writeTextFile(path, text, _expected) {
  await writeFile(path, text, "utf8");
  return null;
}
export const spaces = () => (host.spaces ?? (host.space ? [host.space] : []));
export const panes = () => { host.paneReads++; return host.panes ?? []; };
export const terminals = () => { host.terminalReads++; return host.terminalsList; };
export const focused = () => host.focusedState;
export const closeOverlay = id => { host.closedOverlays.push(id); return null; };
export const appHome = () => host.appHomeDir;
export const home = () => host.homeDir;
export const window = () => ({ active: true, visible: true, platform: process.platform === "win32" ? "windows" : "linux" });
export const shared = key => host.prefs.get(key);
export const setShared = (key, value) => host.prefs.set(key, value);
export const run = (command, args) => host.commands.push({ command, args });
export const watchFolder = () => { throw Error("No native watcher in the test host"); };
export const settings = () => ({ zoom: 1, font_size: 13 });
export const keys = () => [];
export const theme = () => ({});
export const noOp = () => {};
export { noOp as props, noOp as layout,
  noOp as openOverlay, noOp as notify, noOp as pickFolder, noOp as knownAgents, noOp as nextCommand,
  noOp as checking, noOp as hc, noOp as machines, noOp as terminalRows };

// Style methods return the element. Conditions and list ranges still run the panel's own code.
export function div() {
  const el = new Proxy({}, { get: (_, method) => method === "when"
    ? (condition, fn) => condition ? fn(el) : el
    : () => el });
  return el;
}
export { div as h_flex, div as v_flex, div as svg, div as image };
export const InputState = { new: div };
export { InputState as Input, InputState as Editor, InputState as EditorState, InputState as Radio,
  InputState as Button, InputState as Checkbox, InputState as ScrollHandle,
  InputState as Textarea, InputState as TextareaState };
export const Scrollbar = { vertical: div };
export function v_virtual_list(id, count, size, key, render) {
  const info = { id, count, size, key, render };
  host.list = info;
  host.lists.set(id, info);
  return div();
}

export function taskContext() {
  const tasks = [];
  const cx = { notify: noOp, focus_handle: div, timer: { every: noOp },
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    spawn(fn) {
      let done = false;
      tasks.push(Promise.resolve().then(() => fn(cx)).finally(() => { done = true; }));
      return { is_done: () => done };
    },
    async drain() { while (tasks.length) await tasks.shift(); },
  };
  return cx;
}
