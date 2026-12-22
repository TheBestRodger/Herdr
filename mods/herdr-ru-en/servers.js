import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Button, Input, InputState } from "gpui-base";
import { checking, closeOverlay, home, machines, openOverlay, props, readTextFile, run, spaces, theme } from "herdr";
import { setSearchFolder } from "./context-files.js";
import { currentFolderInstructions } from "./context-search.js";
import { tr } from "./language.js";
import { icon, iconButton, searchField } from "./workspace-ui.js";
import { openServerFolder } from "./projects.js";
import { projectExec, sshLocation, sshShell, sshTarget } from "./ssh.js";
import { listDirectories } from "./directory-list.js";

export function chooseServer() {
  openOverlay({ mod: "herdr-ru-en", kind: "dialog", width: 510, height: 420, props: { part: "servers" } });
}

export function chooseContextFolder(project, folder) {
  const { target, machine, folder: root } = project;
  openOverlay({ mod: "herdr-ru-en", kind: "dialog", width: 510, height: 460,
    props: { part: "servers", contextProject: { folder: root, target, machine }, folder } });
}

function splitTokens(text) {
  const out = [];
  for (const match of text.matchAll(/"([^"]*)"|(\S+)/g)) {
    out.push(match[1] ?? match[2]);
  }
  return out;
}

function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp("^" + escaped + "$", "i");
}

async function resolveIncludePaths(pattern, sshDir) {
  const expanded = pattern.startsWith("~/")
    ? home() + "/" + pattern.slice(2)
    : (/^([A-Za-z]:[\\/]|\/)/.test(pattern) ? pattern : sshDir + "/" + pattern);
  const normalized = expanded.replace(/\\/g, "/");
  if (!/[*?]/.test(normalized)) return [normalized];
  const slash = normalized.lastIndexOf("/");
  const dir = slash >= 0 ? normalized.slice(0, slash) || "/" : sshDir;
  const basePattern = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  if (/[*?]/.test(dir)) return [];
  try {
    const [group] = await listDirectories([""], { cwd: dir, on: null });
    const re = globToRegExp(basePattern);
    return (group?.entries ?? [])
      .filter(entry => !entry.dir && re.test(entry.name))
      .map(entry => dir.replace(/\/+$/, "") + "/" + entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

async function readSshConfigTree(filePath, sshDir, seen = new Set(), depth = 0) {
  const key = filePath.replace(/\\/g, "/").toLowerCase();
  if (depth > 3 || seen.has(key)) return "";
  seen.add(key);
  const text = await readTextFile(filePath).catch(() => null);
  if (!text) return "";
  const chunks = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split("#", 1)[0].trim();
    const include = /^Include(?:\s*=\s*|\s+)(.+)$/i.exec(line);
    if (include) {
      for (const pattern of splitTokens(include[1])) {
        const files = await resolveIncludePaths(pattern, sshDir);
        for (const file of files) {
          const nested = await readSshConfigTree(file, sshDir, seen, depth + 1);
          if (nested) chunks.push(nested);
        }
      }
      continue;
    }
    chunks.push(raw);
  }
  return chunks.join("\n");
}

export function savedHosts(config) {
  const hosts = new Map();
  let names = [];
  for (const raw of (config || "").split(/\r?\n/)) {
    const line = raw.split("#", 1)[0].trim();
    const entry = /^(Host|HostName|Match)(?:\s*=\s*|\s+)(.+)$/i.exec(line);
    if (!entry) continue;
    const key = entry[1].toLowerCase();
    if (key === "host") {
      names = splitTokens(entry[2].trim()).filter(sshTarget);
      for (const name of names) if (!hosts.has(name)) hosts.set(name, "");
    } else if (key === "match") names = [];
    else for (const name of names) if (!hosts.get(name)) hosts.set(name, entry[2].trim());
  }
  return [...hosts].sort(([a], [b]) => Number(/^\d/.test(a)) - Number(/^\d/.test(b)) || a.localeCompare(b));
}

const folderLimit = 500;
const listFolders = [
  'case "$1" in "~") dir=$HOME;; "~/"*) dir=$HOME/${1#*/};; *) dir=${1:-.};; esac',
  'cd -P "$dir" || exit',
  'test -r . && test -x . || exit 1',
  'printf "herdr-folders\\0%s\\0" "$PWD"',
  'n=0; for p in ./* ./.[!.]* ./..?*; do',
  '  [ -d "$p" ] || continue',
  '  printf "%s\\0" "${p#./}"',
  '  n=$((n+1)); [ "$n" -gt 500 ] && break',
  'done',
  'if [ "$2" = context ]; then printf "\\0"; ' + currentFolderInstructions + '; fi',
  'exit 0',
].join("\n");

async function serverFolders(server, folder, context) {
  const on = server.machine ?? sshLocation(server.target);
  const r = await projectExec("sh", ["-c", listFolders, "sh", folder, context ? "context" : ""], { on });
  if (r.code !== 0) throw new Error(r.stderr.trim() || tr("Cannot list this folder"));
  const fields = r.stdout.split("\0");
  const marker = fields.findIndex(value => value.endsWith("herdr-folders"));
  if (marker === -1 || !fields[marker + 1]?.startsWith("/") || fields.at(-1) !== "") throw new Error(tr("Cannot list this folder"));
  // An empty record separates directory names from the optional instruction list.
  const end = fields.indexOf("", marker + 2);
  const names = fields.slice(marker + 2, end);
  const files = fields.slice(end + 1).filter(Boolean).map(file => file.replace(/^\.\//, "")).sort();
  return { path: fields[marker + 1], files, names: names.slice(0, folderLimit).sort((a, b) => a.localeCompare(b)),
    limited: names.length > folderLimit };
}

function openSshTerminal(target) {
  const local = spaces().filter(space => !space.machine);
  const space = local.find(space => space.active) ?? local[0];
  const title = "SSH · " + target;
  const argv = sshShell(target);
  if (space) run("tab.new", { space: space.id, folder: home(), name: title, argv });
  else run("space.new", { machine: "", folder: home(), tab: title, argv });
}

function button(id, caption, action, enabled = true) {
  const t = theme();
  return Button.new(id).tab_index(0).h(30).px(9).flex_none().items_center().justify_center()
    .rounded(6).border_1().border_color(t.border).bg(t.surface).text_color(enabled ? t.foreground : t.dim)
    .when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.hover)))
    .on_click((_e, cx) => { if (enabled) action(cx); }).child(caption);
}

export default class Servers {
  init(options, cx) {
    this.closed = false;
    this.context = options.contextProject;
    this.overlay = options.overlay;
    this.address = InputState.new({ placeholder: tr("Absolute path") });
    this.address.on("submit", (_event, task) => this.jump(task));
    if (this.context) {
      this.server = this.context;
      if (!checking()) this.load(options.folder ?? this.context.folder, cx);
      return;
    }
    this.hosts = [];
    this.search = InputState.new({});
    this.search.on("change", (_event, task) => task.notify());
    this.search.on("submit", (_event, task) => this.chooseTyped(task));
    this.search.focus();
    if (checking()) return;
    cx.spawn(async task => {
      const sshDir = home() + "/.ssh";
      const config = await readSshConfigTree(sshDir + "/config", sshDir);
      if (this.closed) return;
      this.hosts = savedHosts(config);
      task.notify();
    });
  }

  close() {
    this.closed = true;
    this.request = null;
    this.search?.release();
    this.search = null;
    this.address?.release();
    this.address = null;
  }

  chooseTyped(cx) {
    const query = this.search.value().trim();
    const saved = this.hosts.find(([name]) => name.toLowerCase() === query.toLowerCase());
    const target = saved?.[0] ?? query;
    if (sshTarget(target)) this.choose({ target }, cx);
  }

  choose(server, cx) {
    this.server = server;
    this.list = null;
    this.address.set_value("");
    this.load("", cx);
  }

  load(folder, cx) {
    const server = this.server;
    const request = {};
    this.request = request;
    this.loading = true;
    this.error = null;
    this.attempt = folder;
    cx.notify();
    cx.spawn(async task => {
      try {
        const list = await serverFolders(server, folder, this.context);
        if (this.closed || this.request !== request) return;
        this.list = list;
        this.address.set_value(list.path);
      } catch (error) {
        if (!this.closed && this.request === request) this.error = error.message || String(error);
      } finally {
        if (!this.closed && this.request === request) {
          this.loading = false;
          task.notify();
        }
      }
    });
  }

  jump(cx) {
    if (this.loading) return;
    const address = this.address.value();
    if (!address.startsWith("/") && address !== "~" && !address.startsWith("~/")) {
      this.error = tr("Enter a path starting with / or ~/.");
      cx.notify();
      return;
    }
    this.load(address, cx);
  }

  back(cx) {
    if (this.context) return closeOverlay(this.overlay);
    this.request = null;
    this.server = null;
    this.search.focus();
    cx.notify();
  }

  serverList(t) {
    const text = this.search.value().trim();
    const query = text.toLowerCase();
    const matches = text => text.toLowerCase().includes(query);
    const hosts = this.hosts.filter(([name, host]) => matches(name + " " + host));
    const native = machines().filter(m => m.name && !m.temporary && matches(m.name));
    const row = (id, name, hint, action) => h_flex().id(id).h(37).flex_none().tooltip(name + " · " + hint)
      .px(8).gap(8).items_center().rounded(6).text_color(action ? t.foreground : t.dim)
      .when(Boolean(action), el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => action(cx)))
      .child(svg("mods/workspace-chrome/server.svg").size(14).flex_none())
      .child(div().flex_1().min_w(0).truncate().child(name))
      .child(div().max_w(230).truncate().text_size(11.5).text_color(t.muted).child(hint))
      .when(Boolean(action), el => el.child(icon("chevron-right", 13).text_color(t.dim)));
    return v_flex().size_full().gap(6)
      .child(h_flex().h(33).px(4).gap(8).flex_none().items_center()
        .child(icon("server", 16).text_color(t.accent))
        .child(div().flex_1().text_size(15).font_semibold().child(tr("Choose server")))
        .child(iconButton(t, "server-close", tr("Close"), icon("x"), () => closeOverlay(this.overlay ?? props()?.overlay))))
      .child(searchField(t, this.search, tr("Search servers"), "server-clear"))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar()
        .when(hosts.length > 0, el => el.child(div().px(8).pt(6).text_size(11).text_color(t.dim).child(tr("SSH connections")))
          .children(hosts.map(([name, host]) => row("ssh-" + name, name, host && host !== name ? host : "SSH", cx => this.choose({ target: name }, cx)))))
        .when(Boolean(sshTarget(text)) && !hosts.some(([name]) => name.toLowerCase() === query),
          el => el.child(row("ssh-address", text, tr("Connect"), cx => this.chooseTyped(cx))))
        .when(native.length > 0, el => el.child(div().px(8).pt(6).text_size(11).text_color(t.dim).child(tr("Herdr machines")))
          .children(native.map(m => row("machine-" + m.name, m.name, m.layout === "ready" ? "Herdr Core" :
            m.layout === "loading" ? tr("Connecting…") : tr("offline"),
            m.layout === "ready" ? cx => this.choose({ machine: m.name }, cx) : null))))
        .when(!hosts.length && !native.length && !sshTarget(text), el => el.child(
          v_flex().min_h(160).px(12).gap(8).items_center().justify_center()
            .child(icon("server", 24).text_color(t.dim))
            .child(div().text_color(t.muted).child(tr(text ? "Enter a server name or SSH address." : "No saved servers")))
            .when(!text, box => box.child(div().text_size(12).text_color(t.dim).child(tr("Type user@host above to connect via SSH.")))))));
  }

  folderList(t) {
    const path = this.list?.path;
    const parent = path && path !== "/" ? path.slice(0, path.lastIndexOf("/")) || "/" : null;
    const server = this.server.machine ?? this.server.target;
    const canOpen = Boolean(path) && !this.loading && !this.error && !(this.context && path === "/");
    return v_flex().size_full().gap(7)
      .child(h_flex().gap(8).items_center()
        .child(button("back-to-servers", tr(this.context ? "Back" : "Servers"), cx => this.back(cx)))
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(server))
        .child(iconButton(t, "folder-close", tr("Close"), icon("x"), () => closeOverlay(this.overlay ?? props()?.overlay))))
      .when(Boolean(this.context), el => el.child(div().text_size(12).text_color(t.muted)
        .child(tr("Search this folder and its subfolders. Only checked files go to the agent."))))
      .child(h_flex().gap(6).items_center()
        .child(button("folder-up", tr("Up"), cx => this.load(parent, cx), Boolean(parent) && !this.loading))
        .when(Boolean(this.context), el => el.child(button("folder-home", tr("Home folder"), cx => this.load("~", cx), !this.loading)))
        .child(Input.new(this.address).flex_1().min_w(0).h(30).px(8).rounded(5).border_1().border_color(t.input).bg(t.surface))
        .child(button("folder-go", tr("Go"), cx => this.jump(cx), !this.loading)))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar()
        .when(this.loading, el => el.child(div().p(8).text_color(t.dim).child(tr("Loading folders…"))))
        .when(Boolean(this.error), el => el.child(div().p(8).text_color(t.blocked).child(this.error)))
        .when(Boolean(this.context && !this.loading && !this.error && this.list?.files?.length), el =>
          el.child(h_flex().flex_none().items_center().gap(8).px(8).py(6).text_color(t.muted)
            .child(svg("mods/workspace-chrome/file-text.svg").size(14).flex_none())
            .child(div().flex_1().min_w(0).child(this.list.files.join(" · ")))))
        .when(!this.loading && !this.error && Boolean(path), el => el.children(this.list.names.map(name =>
          h_flex().id("folder-" + name).h(30).flex_none().gap(8).px(8).items_center().rounded(6).cursor_pointer()
            .hover(s => s.bg(t.hover)).on_click((_e, cx) => this.load((path === "/" ? "" : path) + "/" + name, cx))
            .child(svg("mods/files/folder.svg").size(14).flex_none())
            .child(div().flex_1().min_w(0).truncate().tooltip(name).child(name))))
          .when(!this.list.names.length, el => el.child(div().p(8).text_color(t.dim).child(tr("No subfolders"))))
          .when(this.list.limited, el => el.child(div().p(8).text_color(t.dim).child(tr("Showing 500 folders. Enter a path to go directly to it."))))))
      .child(h_flex().gap(8).items_center()
        .when(Boolean(this.context && path === "/" && !this.error), el => el
          .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.muted).child(tr("Choose a folder below the filesystem root."))))
        .when(Boolean(this.error) && !this.loading, el => el
          .when(Boolean(this.server.target && !this.context), el => el.child(button("ssh-login", tr("Open SSH terminal"), () => {
            closeOverlay(props()?.overlay);
            openSshTerminal(this.server.target);
          })))
          .child(button("folder-retry", tr("Retry"), cx => this.load(this.attempt, cx))))
        .when(!this.context || path !== "/" || Boolean(this.error), el => el.child(div().flex_1()))
        .child(button("open-server-folder", tr(this.context ? "Add search folder" : "Open folder"), cx => {
          if (this.address.value() !== path) return this.jump(cx);
          if (this.context) setSearchFolder(this.context, path, true);
          closeOverlay(this.overlay ?? props()?.overlay);
          if (!this.context) openServerFolder(this.server, path);
        }, canOpen).when(canOpen, el => el.bg(t.solid).text_color(t.solid_foreground).font_semibold()
          .hover(s => s.bg(t.solid).opacity(0.9)))));
  }

  render() {
    const t = theme();
    return v_flex().size_full().p(12).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(this.server ? this.folderList(t) : this.serverList(t));
  }
}
