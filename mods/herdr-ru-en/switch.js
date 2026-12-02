import { h_flex, Radio } from "gpui-base";
import { language, selectLanguage } from "./language.js";

const choices = [["ru", "RU", "Русский"], ["en", "EN", "English"]];

export function languageSwitch(t) {
  const current = language();
  return h_flex().id("layout-language").role("radio_group").accessibility_label("Русский / English")
    .tooltip("Русский / English").flex_none().h(28).mx(3).p(2).gap(1).items_center().rounded(7).border(1).border_color(t.border)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .children(choices.map(([code, label, name]) => {
      const active = code === current;
      return Radio.new(`language-${code}`).checked(active).tab_index(0)
        .accessibility_label(name).w(30).h(22).flex_none()
        .flex().items_center().justify_center().rounded(5).text_size(11).font_semibold()
        .bg(active ? t.solid : t.chrome).text_color(active ? t.solid_foreground : t.muted)
        .when(!active, el => el.cursor_pointer().hover(style => style.bg(t.hover).text_color(t.foreground)))
        .on_change(() => selectLanguage(code)).child(label);
    }));
}
