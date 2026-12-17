// Derived from Herdr App 0.1.18, defaults/mods/new-menu/main.js (Apache-2.0).
// Modified for the Herdr RU/EN layout and its live interface translations.
import { agentPresets, deepSeekColor, deepSeekIconPath, sshProject, terminalTabOptions } from "./projects.js";
import { tr } from "./language.js";
import { openOptions, startAgent as startPreset } from "./launchers.js";
import { CONFIGURABLE_AGENTS, describeAgentOptions } from "./agent-options.js";
import { openOrchestration } from "./orchestration.js";
import { div, svg, image } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { theme, spaces, panes, knownAgents, run, openOverlay, closeOverlay, props, window, keys, shared, setShared } from "herdr";

// The last agents each machine reported, shown at once while knownAgents() checks again.
const KNOWN = "new-menu.agents";
const agentKey = agent => agent.id ?? (agent.key === "antigravity" ? "agy" : agent.key);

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

function shortcut(name) {
  const k = keys().find(b => b.section === "global" && b.action === name);
  return formatShortcut(k?.keys, window()?.platform === "macos");
}

export default class NewMenu {
  init(_props, cx) {
    const space = spaces().find(s => s.active);
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.agents = [];
    if (sshProject(space)) return;
    const machine = space?.machine;
    const where = machine ?? "";
    this.agents = shared(KNOWN)?.[where] ?? [];
    cx.spawn(async cx => {
      try {
        this.agents = await knownAgents({ on: machine });
        setShared(KNOWN, { ...shared(KNOWN), [where]: this.agents });
      }
      catch { this.failed = true; }
      cx.notify();
    });
  }
  close() {
    this.handle?.release();
  }
  row(id, icon, name, action, hint = "", enabled = true) {
    const t = theme();
    return h_flex().id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()
      .text_color(enabled ? t.foreground : t.dim).when(enabled, el => el.hover(s => s.bg(t.selected)))
      .on_click((_e, cx) => { if (enabled) action(cx, _e); })
      .child(icon).child(div().flex_1().min_w(0).truncate().child(name))
      .when(Boolean(hint), el => el.child(div().max_w(190).min_w(0).truncate()
        .tooltip(hint).text_size(11).text_color(t.dim).child(hint)));
  }
  render() {
    const t = theme();
    const space = spaces().find(s => s.active);
    const ssh = sshProject(space);
    const worktrees = Boolean(space) && !ssh;
    const overlay = props()?.overlay;
    const dismiss = () => closeOverlay(overlay);
    const afterClose = action => () => { dismiss(); action(); };
    const startAgent = (agent, cx, event) => {
      const replaceKey = agentKey(agent) === "deepseek" && canReplaceDeepSeekKey && event?.modifiers?.shift === true;
      return startPreset(replaceKey ? "deepseek" : agent, replaceKey, cx, dismiss);
    };
    const installed = this.agents.filter(a => a.installed);
    const installedKeys = new Set(installed.map(agentKey));
    const local = !ssh && !space?.machine;
    const fallbackPresets = local ? agentPresets.filter(agent => !installedKeys.has(agentKey(agent))) : [];
    const launchable = ssh ? agentPresets : [...installed, ...fallbackPresets];
    const launchKeys = new Set(launchable.map(agentKey));
    const unavailable = ssh || this.failed ? [] : this.agents.filter(a => !a.installed && !launchKeys.has(agentKey(a))).slice(0, 2);
    const choices = [...launchable, ...unavailable];
    const canReplaceDeepSeekKey = local && window()?.platform === "windows";
    return v_flex().min_h(0).w_full().h(Math.min(491, 198 + Math.max(1, choices.length + (this.failed ? 1 : 0) + (canReplaceDeepSeekKey ? 1 : 0)) * 31)).bg(t.popover).p(5).text_size(12.8)
      .id("new-menu").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        const agent = /^[1-9]$/.test(e.key) ? launchable[Number(e.key) - 1] : null;
        if (!agent) return;
        startAgent(agent, cx);
      })
      .child(this.row("terminal", svg("icons/shell.svg").size(14), tr("Terminal"), afterClose(() => run("tab.new", terminalTabOptions(space))), shortcut("tab.new")))
      .child(this.row("orchestration", div().w(14).text_color(t.accent).child("→"), tr("Orchestration"), cx => {
        dismiss();
        openOrchestration(cx);
      }))
      .child(div().px(9).pt(8).pb(4).text_size(11).text_color(t.dim).child(tr("Start an agent")))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar()
        .children(choices.map((agent, index) => {
          const key = agent.key ?? agent.id;
          const enabled = index < launchable.length;
          const id = agentKey(agent);
          const configurable = enabled && CONFIGURABLE_AGENTS.has(id);
          const number = index < 9 ? String(index + 1) : "";
          const summary = configurable ? describeAgentOptions(id, undefined, { includeDefaults: id === "codex" }) : "";
          const hint = enabled ? [number, summary].filter(Boolean).join(" · ") : tr("not installed");
          const icon = key === "deepseek"
            ? svg(deepSeekIconPath).size(14).flex_none().text_color(deepSeekColor)
            : ssh || !agent.icon ? svg("icons/shell.svg").size(14)
              : agent.tint ? svg(agent.icon).size(14).text_color(t.foreground) : image(agent.icon).size(14);
          const launch = this.row(key, icon, agent.name, (cx, event) => startAgent(agent, cx, event), hint, enabled);
          if (!configurable) return launch;
          const label = `${agent.name} · ${tr("Configure model, reasoning and permissions")}`;
          return h_flex().w_full().items_center()
            .child(div().min_w(0).flex_1().child(launch))
            .child(Button.new(`options-${id}`).tab_index(0).size(27).flex_none()
              .accessibility_label(label).tooltip(label)
              .on_click(() => { dismiss(); openOptions(id); }).child("⋯"));
        }))
        .when(canReplaceDeepSeekKey, el => el.child(this.row("deepseek-replace-key", div().w(14).child("↻"), tr("Replace DeepSeek API key"), cx => {
          startPreset("deepseek", true, cx, dismiss);
        })))
        .when(!ssh && (this.failed || this.agents.length === 0), el => el.child(div().px(9).py(6).text_color(t.dim).child(this.failed ? tr("Could not check installed agents") : tr("Checking installed agents…")))))
      .child(div().h(1).mx(4).my(5).bg(t.border))
      .child(this.row("space", div().w(14).child("+"), tr("Open folder"), afterClose(() => run("herdr-ru-en.open-project"))))
      .child(this.row("worktree", svg("mods/workspace-chrome/branch.svg").size(14), tr("New worktree…"), afterClose(() => openOverlay({ mod: "worktree", kind: "dialog", width: 460, height: 280, props: { space: space?.id, folder: space?.folder || panes().find(p => p.focused)?.cwd, action: "new" } })), "", worktrees))
      .child(this.row("worktree-open", svg("mods/workspace-chrome/branch.svg").size(14), tr("Open worktree…"), afterClose(() => openOverlay({ mod: "worktree", kind: "dialog", width: 560, height: 480, props: { space: space?.id, folder: space?.folder || panes().find(p => p.focused)?.cwd, action: "open" } })), "", worktrees));
  }
}
