import { div, svg } from "gpui-kit";
import { Button, Radio, h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, run, setShared, theme } from "herdr";
import { tr } from "./language.js";
import { muted, speak, voiceMode, VOICE_KEY } from "./voice.js";

const modes = [
  ["changes", "Summary", "File types or count after local Git edits. Requires Node.js."],
  ["events", "Alerts", "When Codex finishes or needs your input."],
  ["off", "Off", "Only play summaries from Changes on request."],
];

export function openVoiceMenu() {
  openOverlay({ mod: "herdr-ru-en", kind: "dialog", width: 362, height: 304, props: { part: "voice" } });
}

export function voiceButton(t, collapsed) {
  const mode = voiceMode();
  const on = !muted() && mode !== "off";
  const state = muted() ? tr("Muted") : tr(modes.find(([key]) => key === mode)[1]);
  const hint = tr("Codex voice") + " · " + state;
  return Button.new("voice-options").tab_index(0).h(32).flex_none().flex().items_center()
    .px(8).gap(9).rounded(7).cursor_pointer().tooltip(hint).accessibility_label(hint)
    .when(collapsed, el => el.w(32).px(0).justify_center())
    .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(openVoiceMenu)
    .child(svg("mods/herdr-ru-en/voice.svg").size(15).flex_none().text_color(on ? t.accent : t.dim))
    .when(!collapsed, el => el.child(div().flex_1().min_w(0).truncate().child(tr("Voice")))
      .child(div().text_size(11).font_medium().text_color(on ? t.accent : t.dim).child(state))
      .child(svg("mods/workspace-chrome/chevron-right.svg").size(12).flex_none()));
}

export default class VoiceMenu {
  render() {
    const t = theme(), selected = voiceMode(), silent = muted();
    return v_flex().size_full().p(10).gap(4).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().h(31).flex_none().px(7).items_center().gap(9)
        .child(svg("mods/herdr-ru-en/voice.svg").size(18).text_color(t.accent))
        .child(div().flex_1().font_semibold().child(tr("Codex voice")))
        .child(div().text_size(11).text_color(t.muted).child(tr("Russian · Offline"))))
      .child(v_flex().role("radio_group").accessibility_label(tr("Codex voice")).gap(3)
        .children(modes.map(([value, name, description]) => {
          const checked = value === selected;
          return Radio.new("voice-" + value).tab_index(0).checked(checked)
            .accessibility_label(tr(name) + ". " + tr(description))
            .flex().items_center().gap(10).h(66).flex_none().px(9).rounded(7).cursor_pointer()
            .bg(checked ? t.selected : t.popover).hover(s => s.bg(t.hover))
            .on_change(() => setShared(VOICE_KEY, value))
            .child(div().size(14).flex_none().rounded_full().border_1().border_color(checked ? t.accent : t.dim)
              .flex().items_center().justify_center().when(checked, el => el.child(div().size(8).rounded_full().bg(t.accent))))
            .child(v_flex().flex_1().min_w(0).gap(2)
              .child(div().font_medium().child(tr(name)))
              .child(div().text_size(11.5).text_color(t.muted).whitespace_normal().child(tr(description))));
        })))
      .child(Button.new("voice-sample").tab_index(0).flex().h(34).mt(4).flex_none().items_center().justify_center()
        .rounded(6).gap(8).bg(t.solid).text_color(t.solid_foreground).font_medium().cursor_pointer()
        .hover(s => s.opacity(0.9)).accessibility_label(silent ? tr("Enable sound in Herdr") : tr("Play sample"))
        .on_click((_e, cx) => {
          if (!muted()) return speak("sample", cx);
          closeOverlay(props()?.overlay);
          run("app.settings", { section: "alerts" });
        })
        .child(silent ? tr("Enable sound in Herdr") : tr("Play sample")));
  }
}
