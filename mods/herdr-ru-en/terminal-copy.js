import { focused, hc, notify, openOverlay, panes, run, terminalRows, terminals } from "herdr";
import { tr } from "./language.js";

const ROW_CHUNK = 128;
const MAX_SELECTION_ROWS = 20000;
const MAX_VIEW_ROWS = 4000;

export function activeTerminalAddress(address) {
  if (address) return address;
  const f = focused();
  return f?.shown || f?.terminal || null;
}

export function terminalSelection(address) {
  const f = focused();
  if (address) {
    if ((f?.shown === address || f?.terminal === address) && f.selection) return f.selection;
    return terminals().find(t => t.address === address)?.selection ?? null;
  }
  if (f?.selection) return f.selection;
  const target = f?.shown || f?.terminal;
  return target ? (terminals().find(t => t.address === target)?.selection ?? null) : null;
}

export function normalizeSelection(sel) {
  if (!sel?.start || !sel?.end) return null;
  const { start, end } = sel;
  const reversed = end.row < start.row || (end.row === start.row && end.col < start.col);
  return reversed ? { start: end, end: start } : { start, end };
}

function rowTextSlice(row, minCol, maxCol, trimSpaces) {
  const cells = row?.cells ?? [];
  const picked = [];
  let col = 0;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const width = cell.wide ? 2 : 1;
    const endCol = col + width - 1;
    if (endCol >= minCol && col <= maxCol) {
      picked.push(cell.text ?? "");
    }
    col += width;
    if (col > maxCol) break;
  }

  // Always drop trailing unset grid cells (""); explicit space cells (" ") stay when trimSpaces is false.
  let limit = picked.length;
  while (limit > 0 && picked[limit - 1] === "") limit--;
  let line = "";
  for (let i = 0; i < limit; i++) {
    line += picked[i] === "" ? " " : picked[i];
  }
  if (trimSpaces) line = line.replace(/[ \t]+$/u, "");
  return line;
}

function readRowRange(terminal, startRow, endRow) {
  const rows = [];
  let current = Math.max(0, Math.floor(startRow));
  let limit = Math.floor(endRow);
  let total = 0;
  while (current <= limit) {
    const count = Math.min(ROW_CHUNK, limit - current + 1);
    const batch = terminalRows(terminal, current, count);
    if (!batch) return null;
    total = batch.total;
    if (limit >= total) limit = total - 1;
    if (!batch.rows?.length) break;
    for (let i = 0; i < batch.rows.length; i++) {
      rows.push({ index: current + i, row: batch.rows[i] });
    }
    current += batch.rows.length;
    if (current >= total) break;
  }
  return { total, rows };
}

export function extractSelectionText(address, selection) {
  const target = activeTerminalAddress(address);
  const range = normalizeSelection(selection ?? terminalSelection(target));
  if (!target || !range) return null;

  const endRow = Math.min(range.end.row, range.start.row + MAX_SELECTION_ROWS - 1);
  const data = readRowRange(target, range.start.row, endRow);
  if (!data) return null;

  let out = "";
  for (let i = 0; i < data.rows.length; i++) {
    const { index, row } = data.rows[i];
    const first = index === range.start.row;
    const last = index === range.end.row || i === data.rows.length - 1;
    const minCol = first ? Math.max(0, range.start.col) : 0;
    const maxCol = index === range.end.row ? Math.max(0, range.end.col) : Infinity;
    const wrappedNext = Boolean(row.wrapped) && !last;
    out += rowTextSlice(row, minCol, maxCol, !wrappedNext);
    if (!last && !wrappedNext) out += "\n";
  }
  return out;
}

export function readTerminalText(address, maxRows = MAX_VIEW_ROWS) {
  const target = activeTerminalAddress(address);
  if (!target) return null;
  const probe = terminalRows(target, 0, 1);
  if (!probe) return null;
  if (probe.total <= 0) return "";

  const startRow = Math.max(0, probe.total - maxRows);
  const data = readRowRange(target, startRow, probe.total - 1);
  if (!data) return null;

  let out = "";
  for (let i = 0; i < data.rows.length; i++) {
    const { row } = data.rows[i];
    const last = i === data.rows.length - 1;
    const wrappedNext = Boolean(row.wrapped) && !last;
    out += rowTextSlice(row, 0, Infinity, !wrappedNext);
    if (!last && !wrappedNext) out += "\n";
  }
  return out.replace(/\n+$/u, "");
}

export async function loadTerminalText(address) {
  const target = activeTerminalAddress(address);
  if (!target) return "";
  const attached = readTerminalText(target);
  if (attached !== null) return attached;
  try {
    const res = await hc(["read", target, "--lines", "2000"]);
    if (res.code === 0) return (res.stdout ?? "").replace(/\r\n/g, "\n").replace(/\n+$/u, "");
  } catch {}
  return "";
}

export function copyTerminalSelection(address, cx) {
  const target = activeTerminalAddress(address);
  if (!target) return { ok: false, reason: "no-terminal" };
  const sel = terminalSelection(target);
  if (!sel) return { ok: false, reason: "no-selection" };

  const text = extractSelectionText(target, sel);
  if (text !== null) {
    if (!text.length) return { ok: false, reason: "empty" };
    cx.write_to_clipboard(text);
    return { ok: true, text };
  }

  // Fallback if the terminal view is momentarily unavailable to terminalRows.
  run("pane.focus", { terminal: target });
  run("terminal.copy");
  return { ok: true, text: "" };
}

export function focusAndPaste(address, paneId) {
  const inTab = Boolean(paneId) && panes().some(p => p.pane === paneId);
  if (inTab) run("pane.focus", { pane: paneId });
  else if (address) run("pane.focus", { terminal: address });
  run("terminal.paste");
}

export function terminalDisplayTitle(address, paneId) {
  const pane = paneId
    ? panes().find(p => p.pane === paneId)
    : panes().find(p => p.terminal === address);
  if (pane) {
    return pane.name || pane.program?.name || pane.title || tr("Terminal");
  }
  const term = terminals().find(t => t.address === address);
  return term?.name || term?.program?.name || term?.title || address || tr("Terminal");
}

export function openCopyView(address, title) {
  const target = activeTerminalAddress(address);
  if (!target) {
    notify({ title: tr("Copy"), body: tr("No active terminal.") });
    return;
  }
  openOverlay({
    mod: "herdr-ru-en",
    kind: "dialog",
    width: 780,
    height: 560,
    props: {
      part: "copyView",
      terminal: target,
      title: title || terminalDisplayTitle(target),
    },
  });
}
