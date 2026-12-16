import { appHome, exec, playSound, settings, shared } from "herdr";
import { isHomeSession, sshProject } from "./projects.js";

export const VOICE_KEY = "herdr-customs.ru-en.voice";
export const voiceMode = () => {
  const saved = shared(VOICE_KEY);
  return saved === "off" || saved === "events" ? saved : "changes";
};
export const muted = () => settings().sounds?.enabled === false;

function category(path) {
  const file = path.toLowerCase().replaceAll("\\", "/");
  if (/(^|\/)(__tests__|tests?|specs?)\/|[._-](test|spec)\.|(^|\/)test_/.test(file)) return "tests";
  if (/(^|\/)(docs?\/|readme\b)|\.(mdx?|rst|adoc)$/.test(file)) return "docs";
  if (/\.(css|scss|less|sass|html?|vue|svelte|jsx|tsx|svg|qml)$|(^|\/)(layouts|themes)\//.test(file)) return "ui";
  if (/\.(jsonc?|ya?ml|toml|ini|cfg|conf|lock|env)$|(^|\/)(dockerfile|makefile|\.gitignore)$/.test(file)) return "config";
  if (/\.(js|[cm]js|[cm]?ts|py|rs|go|java|kt|c|h|cpp|hpp|cs|rb|sh|ps1|swift|scala|lua|php|dart|sql)$/.test(file)) return "code";
  return "other";
}

// Only known clip names ever reach the player. A staged and unstaged edit
// of the same path counts once, including in the manual Changes preview.
export function changeClip(paths) {
  const unique = new Set(paths);
  if (!unique.size) return null;
  const kinds = new Set(Array.from(unique, category));
  if (kinds.size <= 2 && !kinds.has("other")) return [...kinds].sort().join("-");
  return unique.size <= 10 ? "files-" + unique.size : "files-many";
}

export async function voiceSnapshot(folder, base) {
  try {
    const file = appHome() + "/mods/herdr-ru-en/voice-state.cjs";
    const r = await exec("node", base ? [file, folder, base] : [file, folder], { timeout: 16000 });
    if (r.code === 0) return JSON.parse(r.stdout);
  } catch {}
  return null;
}

export function changedPaths(before, after) {
  if (!before || !after || before.branch !== after.branch) return [];
  if (before.head !== after.head && before.branch === "(detached)") return [];
  const previous = new Map(before.files);
  return after.files.filter(([path, stamp]) => previous.get(path) !== stamp).map(([path]) => path);
}

// Herdr starts MP3s asynchronously. Keep at most one different phrase waiting
// behind the current one. A user's preview takes priority over an automatic cue.
let quietUntil = 0, playing, pending;
export function speak(clip, cx, stillCurrent) {
  if (!clip || muted() || (stillCurrent && !stillCurrent())) return;
  const wait = quietUntil - Date.now();
  if (wait > 0) {
    if (clip === playing || (pending?.manual && stillCurrent)) return;
    const request = pending = { manual: !stillCurrent };
    cx.spawn(async task => {
      await task.sleep(wait);
      if (request === pending) {
        pending = null;
        speak(clip, task, stillCurrent);
      }
    });
    return;
  }
  pending = null;
  playing = clip;
  playSound("mods/herdr-ru-en/voice/" + clip + ".mp3");
  quietUntil = Date.now() + (clip === "sample" || clip === "files-many" ? 5150 : 3500);
}

// One instance in the status bar. Only a seen working -> done/idle edge
// can finish a turn. Looking at a "done" tab also makes it idle.
export class VoiceMonitor {
  turns = new Map();
  mode = "off";

  async finish(address, turn, task) {
    const valid = () => this.turns.get(address) === turn && voiceMode() === "changes" && !muted();
    if (!valid()) return;
    const before = turn.before;
    turn.before = null;
    const after = await voiceSnapshot(turn.folder, before.head);
    if (valid()) speak(changeClip(changedPaths(before, after)), task, valid);
  }

  update(agents, spaces, cx) {
    const mode = muted() ? "off" : voiceMode();
    if (mode !== this.mode) {
      this.turns.clear();
      this.mode = mode;
    }
    if (mode === "off") return;
    const live = new Set();
    for (const agent of agents) {
      if ((agent.app || agent.program?.key) !== "codex") continue;
      const { address, status } = agent;
      live.add(address);
      const space = spaces.find(s => s.id === agent.space);
      let turn = this.turns.get(address);
      if (turn && (turn.space !== agent.space || turn.folder !== space?.folder)) {
        this.turns.delete(address);
        turn = null;
      }
      if (status === "working") {
        if (turn && !turn.finished) continue;
        if (mode === "changes" && (!space?.folder || space.machine || isHomeSession(space) || sshProject(space))) continue;
        turn = { space: agent.space, folder: space?.folder };
        this.turns.set(address, turn);
        if (mode === "changes") cx.spawn(async task => {
          turn.before = await voiceSnapshot(turn.folder);
          // A short turn can finish before the first Git process returns.
          if (turn.before && turn.finished) await this.finish(address, turn, task);
        });
      } else if (turn && !turn.finished) {
        if (status === "blocked" && mode === "changes") continue;
        const done = status === "idle" || status === "done";
        if (!done && status !== "blocked") {
          this.turns.delete(address);
          continue;
        }
        turn.finished = true;
        if (mode === "events") {
          speak(done ? "done" : "blocked", cx, () => this.turns.get(address) === turn && voiceMode() === "events");
        } else if (turn.before) cx.spawn(task => this.finish(address, turn, task));
      }
    }
    for (const id of this.turns.keys()) if (!live.has(id)) this.turns.delete(id);
  }
}
