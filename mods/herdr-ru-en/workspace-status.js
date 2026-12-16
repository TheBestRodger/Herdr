// Derived from Herdr App 0.1.18, defaults/mods/workspace-status/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { tr, language, counted } from "./language.js";
import { sshProject, unreportedAgentTabs } from "./projects.js";
import { Subscriptions } from "./subscriptions.js";
import { muted, voiceMode, VoiceMonitor } from "./voice.js";
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, theme, run, window, keys, settings, checking } from "herdr";

function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

export default class WorkspaceStatus {
  init(options, cx) {
    this.quotas = new Subscriptions(options, cx);
    if (!this.quotas.details && !checking()) {
      this.voice = new VoiceMonitor();
      // A minimized window stops painting. Read Herdr's in-memory status
      // there too. Git is still queried only on the two edges of a turn.
      cx.timer.every(1000, tick => {
        if (window()?.visible !== false) return;
        const reports = muted() || voiceMode() === "off" ? [] : agents();
        this.voice.update(reports, reports.length ? spaces() : [], tick);
      });
    }
    this.width = 1200;
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const key = formatShortcut(b?.keys, window()?.platform === "macos");
    return key ? `${key}  ${tr("commands")}` : tr("commands");
  }

  render(cx) {
    if (this.quotas.details) return this.quotas.panel();
    const t = theme();
    const projects = spaces(), reports = agents();
    this.voice?.update(reports, projects, cx);
    const space = projects.find(s => s.active);
    const ssh = sshProject(space);
    const host = space?.machine ?? ssh?.target;
    const list = reports.filter(agent => agent.space === space?.id);
    const count = list.length + unreportedAgentTabs(space, list).length;
    const needs = list.filter(a => a.status === "blocked").length;
    const label = (icon, text) => h_flex().min_w(0).gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13).flex_none()).child(div().max_w(160).truncate().child(text));
    return h_flex().size_full().min_w(0).px(this.width < 600 ? 6 : 14).gap(this.width < 790 ? 7 : 12).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .on_size_change((size, cx) => {
        const width = Math.round(size.width / settings().zoom);
        if (width !== this.width) { this.width = width; cx.notify(); }
      })
      .child(label(host ? "server" : "monitor", host ?? tr("This computer")))
      .when(!ssh && Boolean(space?.branch) && this.width >= 430, el => el.child(label("branch", space.branch)))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t[space?.status] ?? t.dim)).child(counted(count, "agent", "agents", "агент", "агента", "агентов"))
        .when(needs > 0, el => el.child(div().text_color(t.blocked).child(language() === "ru" ? `· ждут ответа: ${needs}` : `· ${needs} ${needs === 1 ? "needs" : "need"} you`))))
      .child(this.quotas.strip(t, this.width, Boolean(space?.machine)))
      .when(this.width < 790, el => el.child(div().flex_1()))
      .child(div().id("palette").flex_none().text_color(t.dim).tooltip(this.hint(t)).on_click(() => run("app.palette")).child(this.width < 600 ? "⋯" : this.hint(t)));
  }
}
