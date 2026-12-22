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
  zoom: 1, openOverlay: null, spaces: null, theme: null, layout: null, props: null, soundEnabled: true, visible: true,
  calls: [], commands: [], prefs: new Map(), paneReads: 0, terminalReads: 0,
  closedOverlays: [], focusedState: null, terminalsList: [], appHomeDir: null, homeDir: null,
  lists: new Map(), bindings: [], agentList: [], notifications: [], sounds: [],
  knownAgents: () => [],
  execOnMachine: () => { throw Error("Unexpected machine command in the test host"); },
};
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: key => host.prefs.get(key) ?? null, setItem: (key, value) => host.prefs.set(key, value),
  removeItem: key => host.prefs.delete(key),
} });
const execute = promisify(execFile);
export async function exec(program, args, { cwd, timeout = 30000, on } = {}) {
  host.calls.push({ program, args });
  if (on) return host.execOnMachine(on, program, args);
  if ((program === "ssh" || program === "ssh.exe") && host.execSsh) return host.execSsh(args);
  if (host.execLocal) return host.execLocal(program, args, { cwd, timeout });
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
export async function readTextFile(path, { on } = {}) {
  if (on && host.readOnMachine) return host.readOnMachine(on, path);
  try {
    const bytes = await readFile(path);
    if (bytes.length > 1 << 20) throw Error("File exceeds the Herdr text preview limit");
    return bytes.toString("utf8");
  }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
export async function writeTextFile(path, text, expected) {
  if (await readTextFile(path) !== expected) throw Error("Stale file snapshot");
  await writeFile(path, text, "utf8");
  return null;
}
export const spaces = () => (host.spaces ?? (host.space ? [host.space] : []));
export const panes = () => { host.paneReads++; return host.panes ?? []; };
export const terminals = () => { host.terminalReads++; return host.terminalsList; };
export const focused = () => host.focusedState;
export const agents = () => host.agentList ?? [];
export const pickFolder = opts => host.pickFolder?.(opts) ?? null;
export const pickFiles = opts => host.pickFiles?.(opts) ?? null;
export const hc = args => host.hc?.(args);
export const notify = message => host.notifications.push(message);
export const playSound = sound => host.sounds.push(sound);
export const closeOverlay = id => { host.closedOverlays.push(id); return null; };
export const openOverlay = spec => host.openOverlay?.(spec);
export const appHome = () => host.appHomeDir;
export const home = () => host.homeDir;
export const window = () => ({ active: true, visible: host.visible, platform: process.platform === "win32" ? "windows" : "linux", ...host.windowInfo });
export const shared = key => host.prefs.get(key);
export const setShared = (key, value) => host.prefs.set(key, value);
export const run = (command, args) => host.commands.push({ command, args });
export const watchFolder = () => { throw Error("No native watcher in the test host"); };
export const settings = () => ({ zoom: host.zoom, theme: host.theme, font_size: 13, sounds: { enabled: host.soundEnabled } });
export const layout = () => host.layout;
export const props = () => host.props;
export const updates = () => ({ app: { ready: false } });
export const keys = () => host.keymap ?? [];
export const theme = () => host.colors ?? {};
export const noOp = () => {};
export const knownAgents = options => host.knownAgents(options);
export const machines = () => host.machineList ?? [];
export { noOp as setAgentOrder, noOp as nextCommand,
  noOp as checking, noOp as terminalRows };

// Style methods return the element. Conditions and list ranges still run the panel's own code.
let capturing;
let virtualListRenderDepth = 0;
const layoutForbiddenHandlers = new Set([
  "on_click", "on_mouse_down", "on_mouse_up", "on_mouse_move", "on_mouse_down_out",
  "on_window_mouse_move", "on_window_mouse_up", "on_hover", "on_key_down", "on_key_up",
  "on_modifiers_changed", "on_scroll_wheel", "on_pinch", "on_action", "on_drop",
  "on_size_change", "on_change", "on_step", "on_open_change", "on_confirm", "on_dismiss",
  "on_item_click", "on_item_secondary_click",
]);
export function renderHandlers(view, cx, event) {
  const handlers = new Map(), previous = capturing;
  capturing = { event, handlers };
  try { view.render(cx); } finally { capturing = previous; }
  return handlers;
}

export const renderButtons = (view, cx) => renderHandlers(view, cx, "on_click");

// Capture text children as the panel builds them. No GPUI layout runs in this host.
export function renderText(view, cx) {
  const text = [], previous = capturing;
  capturing = { text };
  try { view.render(cx); } finally { capturing = previous; }
  return text;
}

export function div(id, listInfo) {
  let elementId = typeof id === "string" ? id : null;
  const el = new Proxy({}, { get: (_, method) => {
    if (method === "when") return (condition, fn) => condition ? fn(el) : el;
    if (method === "id") return nextId => { if (typeof nextId === "string") elementId = nextId; return el; };
    if (virtualListRenderDepth > 0 && layoutForbiddenHandlers.has(method)) {
      throw Error(`${method} cannot be registered inside a virtual list renderer`);
    }
    if (method === "on_item_click" && listInfo) {
      return handler => { listInfo.onItemClick = handler; return el; };
    }
    if (method === "child" && capturing?.text) {
      return child => { if (typeof child === "string") capturing.text.push(child); return el; };
    }
    if (capturing?.event === method && elementId) {
      return (...args) => {
        const id = method === "on_action" ? args[0] : elementId;
        if (capturing.handlers.has(id)) {
          const kind = method === "on_click" ? "button" : method;
          throw Error(`Duplicate ${kind} ID in one render: ${id}`);
        }
        capturing.handlers.set(id, args.at(-1));
        return el;
      };
    }
    return () => el;
  } });
  return el;
}
export { div as h_flex, div as v_flex, div as svg, div as image };
export const Input = { new: div };
export { Input as Editor, Input as Radio, Input as Button, Input as Checkbox, Input as ScrollHandle, Input as VirtualListScrollHandle, Input as Textarea };
export const InputState = { new({ value = "" } = {}) {
  const handlers = new Map();
  let range = { start: 0, end: 0 };
  return {
    value: () => value, set_value: next => { value = next; },
    selected_range: () => range, set_selected_range: next => { range = next; },
    on: (event, fn) => handlers.set(event, fn), emit: (event, cx) => handlers.get(event)?.({}, cx),
    set_soft_wrap: noOp, focus: noOp, release: noOp,
  };
} };
export { InputState as EditorState };
export const TextareaState = { new({ value = "" }) {
  return {
    value: () => value, set_value: next => { value = next; },
    set_auto_grow: noOp, focus: noOp, on: noOp, release: noOp,
  };
} };
export const Scrollbar = { vertical: div };
export function v_virtual_list(id, count, size, key, render) {
  const info = {
    id, count, size, key, onItemClick: null,
    render(range, cx) {
      virtualListRenderDepth++;
      try { return render(range, cx); } finally { virtualListRenderDepth--; }
    },
  };
  host.list = info;
  host.lists.set(id, info);
  return div(undefined, info);
}

export function taskContext() {
  const tasks = [];
  const cx = { notify: noOp, focus_handle: div, timer: { every: noOp, after: (_ms, action) => cx.spawn(action) },
    bind_keys(bindings) { host.bindings.push(...bindings); return bindings.length; },
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    spawn(fn) {
      let done = false;
      tasks.push(Promise.resolve().then(() => fn(cx)).finally(() => { done = true; }));
      return { is_done: () => done, cancel: noOp };
    },
    async drain() { while (tasks.length) await tasks.shift(); },
  };
  return cx;
}
