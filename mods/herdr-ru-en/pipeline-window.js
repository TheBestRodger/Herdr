import { div } from "gpui-kit";
import { settings, shared, setShared, theme } from "herdr";
import { tr } from "./language.js";

const sizes = {
  editor: { width: 700, height: 650, minWidth: 420, minHeight: 400 },
  monitor: { width: 650, height: 500, minWidth: 420, minHeight: 350 },
};

const zoom = () => settings().zoom || 1;
const fit = (n, min, max) => Math.min(max, Math.max(min, Math.round(n)));

export function dragMarker() {
  const t = theme();
  return div().relative().flex_none().w(9).h(14).tooltip(tr("Drag to move"))
    .children(Array.from({ length: 6 }, (_, index) =>
      div().absolute().left(5 * (index % 2)).top(5 * Math.floor(index / 2)).size(3).rounded(2).bg(t.dim)));
}

// Herdr moves the native window by its title. The mod controls its intrinsic
// size, so resizing never remounts the form or restarts a running pipeline.
export class PipelineWindow {
  constructor(kind, defaultHeight = sizes[kind].height) {
    this.kind = kind;
    this.defaultHeight = defaultHeight;
    this.key = "herdr-customs.ru-en.orchestration.size." + kind;
    const saved = shared(this.key);
    this.width = Number.isFinite(saved?.width) ? saved.width : sizes[kind].width;
    this.height = Number.isFinite(saved?.height) ? saved.height : defaultHeight;
  }

  bounds() {
    const viewport = globalThis.window?.viewport_size?.();
    const scale = zoom();
    const maxWidth = viewport?.width ? Math.max(1, Math.floor(viewport.width / scale) - 16) : 4096;
    const maxHeight = viewport?.height ? Math.max(1, Math.floor(viewport.height / scale) - 16) : 4096;
    const { minWidth, minHeight } = sizes[this.kind];
    return { width: fit(this.width, minWidth, maxWidth), height: fit(this.height, minHeight, maxHeight),
      minWidth, minHeight, maxWidth, maxHeight };
  }

  start(axis, size, event, cx) {
    cx.stop_propagation();
    if (event.click_count === 2) {
      this.drag = null;
      this.width = sizes[this.kind].width;
      this.height = this.defaultHeight;
      this.save();
    } else {
      this.drag = { axis, size, point: event.position, scale: zoom() };
    }
    cx.notify();
  }

  move(event, cx) {
    if (!this.drag) return;
    // The button may have been released while the pointer was outside Herdr.
    if (event.pressed_button !== "left") return this.end(cx);
    const { axis, size, point, scale } = this.drag;
    if (axis !== "bottom") this.width = fit(size.width + (event.position.x - point.x) / scale, size.minWidth, size.maxWidth);
    if (axis !== "right") this.height = fit(size.height + (event.position.y - point.y) / scale, size.minHeight, size.maxHeight);
    cx.notify();
  }

  save() {
    setShared(this.key, { width: this.width, height: this.height });
  }

  end(cx) {
    if (!this.drag) return;
    this.drag = null;
    this.save();
    cx.notify();
  }

  render(content, compact = false) {
    const t = theme(), size = this.bounds();
    const grip = axis => div().id(this.kind + "-resize-" + axis).absolute()
      .on_mouse_down("left", (event, cx) => this.start(axis, size, event, cx));
    const frame = div().id(this.kind + "-window").relative().w(size.width)
      .when(!compact, el => el.h(size.height))
      .on_window_mouse_move((event, cx) => this.move(event, cx))
      .on_window_mouse_up("left", (_event, cx) => this.end(cx))
      .child(content({ width: size.width, height: compact ? null : size.height }))
      .child(grip("right").right(0).top(0).bottom(compact ? 0 : 16).w(6).cursor_ew_resize());
    if (compact) return frame;
    return frame
      .child(grip("bottom").left(0).right(16).bottom(0).h(6).cursor_ns_resize())
      .child(grip("corner").right(0).bottom(0).size(16).cursor_nwse_resize()
        .tooltip(tr("Drag to resize. Double-click to reset the size."))
        .rounded(4).hover(style => style.bg(t.hover))
        .children([0, 1, 2].flatMap(x => Array.from({ length: 3 - x }, (_, y) =>
          div().absolute().right(3 + 4 * x).bottom(3 + 4 * y).size(2).rounded(1).bg(this.drag ? t.accent : t.dim)))));
  }
}
