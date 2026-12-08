// Keyboard keys, a popup from the ray-theme status bar (workspace-status-big opens
// it with props { terminal }: the terminal focused when the chip was pressed).
// Each key is pressed in that terminal with `hc keys`, so the popup stays open
// and the terminal never needs the focus back.
// - Backspace held down repeats, faster the longer it is held.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { hc, panes, props, theme } from "herdr";
import { tr } from "./i18n/i18n.js";

const ICONS = "mods/ray-keys/icons";
const HOLD_MS = 350; // before a held key starts repeating
const REPEAT_MS = 70;

const icon = (name, size) => svg(`${ICONS}/${name}.svg`).size(size).flex_none();

export default class Keys extends View {
  init() {
    this.seq = 0;
    this.down = null; // { id, seq } of the key held down
  }

  target() {
    return props()?.terminal ?? null;
  }

  press(keys) {
    const terminal = this.target();
    if (terminal) hc(["keys", terminal, ...keys]).catch(() => {});
  }

  // Sends once now, then (still held after HOLD_MS) again and again, a few at a time.
  hold(key, seq, cx) {
    this.press([key]);
    cx.spawn(async (cx) => {
      await cx.sleep(HOLD_MS);
      for (let n = 0; this.down?.seq === seq; n++) {
        this.press(Array(n < 10 ? 1 : n < 30 ? 2 : 4).fill(key));
        await cx.sleep(REPEAT_MS);
      }
    });
  }

  release(cx) {
    if (!this.down) return;
    this.down = null;
    cx.notify();
  }

  key(t, { id, label, glyph, keys, repeat = false, primary = false, wide = false }) {
    const down = this.down?.id === id;
    return v_flex().id(`key-${id}`).h(64).when(wide, (el) => el.flex_1()).when(!wide, (el) => el.w(96)).flex_none()
      .items_center().justify_center().gap(6).rounded(12).cursor_pointer()
      .border_1().border_b(3)
      .when(primary, (el) => el.bg(`${t.accent}26`).border_color(`${t.accent}66`).text_color(t.accent))
      .when(!primary, (el) => el.bg(t.background).border_color(t.border).text_color(t.foreground))
      .when(down, (el) => el.border_b(1).mt(2).bg(primary ? `${t.accent}40` : t.selected))
      .hover((s) => s.bg(primary ? `${t.accent}33` : t.hover))
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.down = { id, seq: ++this.seq };
        if (repeat) this.hold(keys[0], this.down.seq, cx);
        else this.press(keys);
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => this.release(cx))
      .on_hover((on, cx) => { if (!on && this.down?.id === id) this.release(cx); })
      .child(icon(glyph, 18))
      .child(div().text_size(11.5).font_medium().text_color(primary ? t.accent : t.muted).child(label));
  }

  render() {
    const t = theme();
    const terminal = this.target();
    const pane = panes().find((p) => p.terminal === terminal);
    const where = pane ? pane.name ?? pane.title ?? terminal : terminal;
    return v_flex().id("ray-keys").size_full().bg(t.popover).text_color(t.foreground)
      .on_mouse_up("left", (_e, cx) => this.release(cx))
      .child(h_flex().flex_none().h(44).px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(h_flex().size(24).flex_none().items_center().justify_center().rounded(7).bg(`${t.accent}26`).text_color(t.accent).child(icon("keyboard", 13)))
        .child(div().text_size(13.5).font_semibold().child(tr("Keyboard")))
        .child(div().flex_1())
        .when(Boolean(terminal), (el) => el.child(h_flex().min_w(0).gap(6).items_center().text_size(11.5).text_color(t.dim)
          .child(div().size(6).flex_none().rounded(3).bg(t.done))
          .child(div().min_w(0).max_w(170).truncate().child(where)))))
      .when(!terminal, (el) => el.child(div().flex_1().p(18).text_size(12.5).text_color(t.dim)
        .child(tr("Click a terminal first, then open this again."))))
      .when(Boolean(terminal), (el) => el
        .child(v_flex().flex_1().p(12).gap(8)
          .child(h_flex().gap(8)
            .child(this.key(t, { id: "tab", label: "Tab", glyph: "tab", keys: ["tab"] }))
            .child(this.key(t, { id: "backspace", label: tr("Backspace (hold)"), glyph: "delete", keys: ["backspace"], repeat: true, wide: true })))
          .child(h_flex().gap(8)
            .child(this.key(t, { id: "space", label: tr("Space"), glyph: "space", keys: ["space"], wide: true }))
            .child(this.key(t, { id: "enter", label: "Enter", glyph: "enter", keys: ["enter"], primary: true }))))
        .child(h_flex().flex_none().h(30).px(14).items_center().border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
          .child(tr("Keys go to that terminal; the popup stays open."))
          .child(div().flex_1()).child("esc")));
  }
}
