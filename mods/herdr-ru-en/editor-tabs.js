import { panes, run, setShared, shared, spaces } from "herdr";
import { projectLocation } from "./projects.js";
import { tr } from "./language.js";

// All copies share a module, but only the owning view touches its EditorState.
// Core persists tab props. Keep text, pending actions and drafts out of those props.
const live = new Map(), drafts = new Map(), revisions = new Map(), opening = new Set();
const revisionKey = "herdr-customs.ru-en.editor-revision";
const refreshViews = () => setShared(revisionKey, (shared(revisionKey) ?? 0) + 1);
const fileKey = ({ cwd, on }, path) => JSON.stringify([cwd, on ?? null, path]);
const editorKey = (place, path) => JSON.stringify([place.space, fileKey(place, path)]);

export function documentRevision(place, path) {
  return revisions.get(fileKey(place, path)) ?? 0;
}

export function markDocumentSaved(place, path) {
  revisions.set(fileKey(place, path), documentRevision(place, path) + 1);
  refreshViews();
}

export function openEditor({ space, cwd, on }, path, range = null) {
  const project = spaces().find(s => s.id === space && s.active);
  if (!project || !cwd || !path) return;
  const key = editorKey({ space, cwd, on }, path);
  const existing = project.tabs.find(tab => live.get(tab.id)?.key === key);
  if (existing) {
    const entry = live.get(existing.id);
    entry.jump = { range };
    run("tab.select", { id: existing.id });
    if (existing.panes > 1) run("pane.focus", { pane: entry.pane });
    refreshViews();
    return;
  }
  // After restart a restored tab is only instantiated the first time it's shown.
  const restored = project.tabs.find(tab => !live.has(tab.id) && tab.name === path &&
    panes().some(p => p.tab === tab.id && p.mod === "herdr-ru-en"));
  if (restored) {
    run("tab.select", { id: restored.id });
    return;
  }
  opening.add(key);
  run("tab.new", { space, name: path, mod: "herdr-ru-en",
    props: { part: "fileEditor", cwd, on, space, path, range } });
}

export function attachEditor(place) {
  const key = editorKey(place, place.path);
  const entry = { key, space: place.space, path: place.path, cwd: place.cwd, on: place.on, fresh: opening.delete(key), dirty: false, version: 0 };
  const draft = drafts.get(key);
  drafts.delete(key);
  bindEditor(entry);
  return { entry, draft };
}

// tab.new can initialize a view while both spaces() and panes() still refer to the
// previous tab. Only use this mapping for tab UI, never to authorize file access.
export function bindEditor(entry) {
  if (entry.tab) return;
  const project = spaces().find(s => s.id === entry.space);
  if (!project) return;
  const mods = panes().filter(p => p.mod === "herdr-ru-en" && !live.has(p.tab));
  const available = project.tabs.filter(tab => mods.some(p => p.tab === tab.id));
  const named = available.filter(tab => tab.name === entry.path);
  // A restored tab may have been renamed. Newly created tabs always use the path.
  const tab = named.find(t => t.active) ?? (named.length === 1 ? named[0] : null)
    ?? (!entry.fresh && project.active && available.find(t => t.active));
  if (!tab) return;
  entry.tab = tab.id;
  entry.pane = mods.find(p => p.tab === tab.id).pane;
  live.set(tab.id, entry);
  refreshViews();
}

// Validate the original project, machine and directory even after the user switches tabs.
export function ownsDocument(entry) {
  const project = spaces().find(s => s.id === entry.space);
  return Boolean(project && editorKey(projectLocation(project), entry.path) === entry.key);
}

export function checkOwner(entry) {
  if (!ownsDocument(entry)) {
    throw new Error(tr("Reopen the file from its project folder."));
  }
}

export function detachEditor(entry, draft) {
  if (live.get(entry.tab) === entry) live.delete(entry.tab);
  // Native close commands bypass the mod's buttons. Allow reopening during this session.
  if (draft) drafts.set(entry.key, draft);
}

export function editorInfo(tab) {
  return live.get(tab);
}

export function markEdited(entry, dirty) {
  entry.version++;
  entry.discarded = false;
  if (entry.dirty === dirty) return;
  entry.dirty = dirty;
  refreshViews();
}

export function requestClose(command, args, skipped = new Map()) {
  const entry = Array.from(live.values()).find(item => {
    if (!item.saving && (!item.dirty || skipped.get(item) === item.version)) return false;
    return command === "window.close" || (command === "space.close" && item.space === args.id) ||
      (command === "tab.close" && item.tab === args.id) || (command === "pane.close" && item.pane === args.pane);
  });
  if (!entry) {
    for (const [item, version] of skipped) item.discarded = item.version === version;
    return run(command, args);
  }
  entry.close = { command, args, skipped };
  if (!spaces().some(s => s.active && s.id === entry.space)) run("space.select", { id: entry.space });
  run("tab.select", { id: entry.tab });
  run("pane.focus", { pane: entry.pane });
  refreshViews();
}

export function finishClose(entry, discard = false) {
  const request = entry.close;
  if (!request || entry.saving || (entry.dirty && !discard)) return;
  entry.close = null;
  // Recheck all involved editors. Discard decisions only apply to the text the user saw.
  if (discard) request.skipped.set(entry, entry.version);
  requestClose(request.command, request.args, request.skipped);
}
