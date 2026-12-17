// Read the clients' local indexes on demand. No shell, API requests or changes to a session.
const fs = require("node:fs");
const { homedir } = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { fileURLToPath } = require("node:url");

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const clean = value => String(value || "").replace(/[\s\x00-\x1f]+/g, " ").trim().slice(0, 120);
const files = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [];

function clientDirs() {
  const home = homedir(), env = process.env;
  return {
    codex: env.CODEX_HOME || path.join(home, ".codex"),
    agy: path.join(home, ".gemini", "antigravity-cli"),
    claude: env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"),
    deepseek: process.platform === "win32"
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

function codex(dir, add) {
  const file = files(dir).map(entry => entry.name).filter(name => /^state_\d+\.sqlite$/.test(name))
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
    // The rollout path in the index stays the same when Codex compresses a chat.
    if (!row.rollout_path || !(fs.existsSync(row.rollout_path) || fs.existsSync(row.rollout_path + ".zst"))) continue;
    // Older versions forgot the SSH space ID when its last tab closed. This hint
    // may only match a project already known to the layout, never create a host.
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
    try { row = JSON.parse(line); } catch { continue; } // A writer may still be appending.
    if (row) visit(row);
  }
}

async function agy(dir, add) {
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

// Launches with an initial prompt can have a transcript but no typed input.
// For these, look for the working directory in a bounded prefix only.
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

// Claude Code and the DeepSeek wrapper use separate profiles. Entries in
// history.jsonl can outlive deleted sessions, so check the transcript filenames.
async function claude(dir, add) {
  const projects = path.join(dir, "projects");
  const transcripts = new Map();
  for (const project of files(projects)) {
    if (!project.isDirectory()) continue;
    for (const file of files(path.join(projects, project.name))) {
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
  for (const [agent, read] of Object.entries({ codex, agy, claude, deepseek: claude })) {
    try {
      await read(dirs[agent], (id, folder, title, updated, ssh) => {
        if (!uuid.test(id) || typeof folder !== "string" || !path.isAbsolute(folder) || folder.includes("\0")) return;
        if (process.platform === "win32") folder = folder.replace(/^\\\\\?\\([A-Za-z]:\\)/, "$1");
        chats.push({ agent, id, folder, title: clean(title), updated: Number(updated) || 0, ssh });
      });
    } catch { failed.push(agent); }
  }
  return { chats: chats.sort((a, b) => b.updated - a.updated), failed };
}

module.exports = { readHistory };
if (require.main === module) readHistory().then(result => process.stdout.write(JSON.stringify(result)));
