import { writeTextFile } from "herdr";
import { tr } from "./language.js";
import { projectRead } from "./ssh.js";

const byteLimit = 1 << 20;

function target({ cwd, on, path }) {
  const windows = /^(?:[a-z]:[/\\]|\\\\|\/\/)/i.test(cwd);
  if (typeof cwd !== "string" || (!windows && !cwd.startsWith("/")) || cwd.includes("\0") ||
      typeof path !== "string" || path.includes("\0") || path.split("/").some(part => !part || part === "." || part === "..") ||
      (windows && /[\\:]/.test(path)) || (on != null && (typeof on !== "string" || !on || on === "ssh:"))) {
    throw new Error(tr("Invalid file path"));
  }
  const separator = cwd.endsWith("/") || (windows && cwd.endsWith("\\")) ? "" : "/";
  return { file: cwd + separator + path, identity: JSON.stringify([cwd, on ?? null, path]) };
}

function invalidText() {
  return new Error(tr("Only UTF-8 text files up to 1 MiB can be edited"));
}

function checkText(raw) {
  // SSH stdout may contain replacement characters from lossy decoding. Never save those bytes back.
  if (typeof raw !== "string" || raw.length > byteLimit || /[\0\uFFFD\uD800-\uDFFF]/u.test(raw)) throw invalidText();
  if (raw.length <= byteLimit / 3) return;
  let bytes = 0;
  for (const char of raw) {
    const cp = char.codePointAt(0);
    bytes += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
    if (bytes > byteLimit) throw invalidText();
  }
}

function snapshot(raw, identity, readOnly, defaultEol = "\n") {
  checkText(raw);
  const bom = raw.startsWith("\uFEFF");
  const eol = raw.match(/\r\n?|\n/)?.[0] ?? defaultEol;
  const text = raw.slice(bom ? 1 : 0).replace(/\r\n?/g, "\n");
  return { identity, raw, text, bom, eol, readOnly };
}

export async function loadDocument(location) {
  const { file, identity } = target(location);
  let raw;
  try { raw = await projectRead(file, { on: location.on }); }
  catch { throw new Error(tr("Cannot preview this file (binary, too large, or unreadable)")); }
  if (raw == null) throw new Error(tr("This file is no longer available"));
  // Herdr's conditional write API is local only. Neither exec nor sshExec accepts stdin.
  return snapshot(raw, identity, location.on != null);
}

function encode(document, text) {
  if (typeof text !== "string" || text.length > byteLimit) throw invalidText();
  let body = text.replace(/\r\n?/g, "\n");
  if (document.raw.includes("\r") && /[\r\n]/.test(document.raw.replaceAll(document.eol, ""))) {
    // Keep each existing line separator for mixed files. New lines inherit the first one.
    const endings = document.raw.matchAll(/\r\n?|\n/g);
    body = body.replace(/\n/g, () => endings.next().value?.[0] ?? document.eol);
  } else if (document.eol !== "\n") body = body.replaceAll("\n", document.eol);
  return (document.bom ? "\uFEFF" : "") + body;
}

function conflict() {
  return Object.assign(new Error(tr("File changed on disk")), { conflict: true });
}

// A native close can interrupt the notification after the host finished writing.
// Only adopt that write as our new baseline if its bytes match exactly.
export async function recoverDocument(location, draft) {
  if (draft.pending !== undefined) {
    try {
      const current = await loadDocument(location);
      if (current.raw === encode(draft.document, draft.pending)) return current;
    } catch { /* The draft is still useful if the file became unreadable. */ }
  }
  return draft.document;
}

export async function saveDocument(location, document, text) {
  const { file, identity } = target(location);
  if (location.on != null || document?.readOnly) throw new Error(tr("Remote files are read-only"));
  if (identity !== document?.identity || typeof document.raw !== "string") throw new Error(tr("Invalid file path"));
  const next = snapshot(encode(document, text), identity, false, document.eol);
  if (next.raw === document.raw) return document;
  try {
    await writeTextFile(file, next.raw, document.raw);
  } catch {
    // The host rejects both write errors and stale snapshots. Only re-read on failure.
    const current = await projectRead(file).catch(() => document.raw);
    if (current !== document.raw) throw conflict();
    throw new Error(tr("Could not save file"));
  }
  return next;
}
