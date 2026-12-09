// 앱 한 줄: 드래그 핸들, 아이콘, 이름, 삭제, 번호.

import { div, image } from "gpui-kit";
import { h_flex } from "gpui-base";

export const ROW_HEIGHT = 44;
const ICON_SIZE = 22;

function appIcon(app, t) {
  if (app.icon) return image(app.icon).size(ICON_SIZE).flex_none().rounded(5);
  return h_flex().size(ICON_SIZE).flex_none().rounded(5).items_center().justify_center().bg(t.raised)
    .text_size(12).font_bold().text_color(t.muted).child([...app.name][0]?.toUpperCase() ?? "?");
}

/**
 * state: { selected, dragging, over } (dragging/over는 순서, 없으면 null).
 * on: { open, remove, dragStart, dragOver, drop } — 모두 (index, cx).
 */
export function appRow(app, index, state, on, t) {
  const selected = index === state.selected;
  const dragging = state.dragging !== null;
  const isSource = state.dragging === index;
  const isTarget = dragging && state.over === index && !isSource;
  const stop = (_e, cx) => cx.stop_propagation();
  return h_flex().relative().id(`ow-app-${app.key}`).h(ROW_HEIGHT).flex_none().pl(4).pr(12).gap(8).items_center().rounded(10)
    .when(selected && !dragging, (el) => el.bg(t.selected))
    .when(!selected && !dragging, (el) => el.hover((s) => s.bg(t.hover)))
    .when(isSource, (el) => el.opacity(0.45))
    .when(isTarget, (el) => el.child(
      div().absolute().left(0).right(0).h(2).bg(t.accent)
        .when(state.dragging < index, (line) => line.bottom(0))
        .when(state.dragging > index, (line) => line.top(0))))
    .on_mouse_move((_e, cx) => on.dragOver(index, cx))
    .on_mouse_up("left", (_e, cx) => on.drop(index, cx))
    .on_click((_e, cx) => on.open(index, cx))
    .child(h_flex().id(`ow-grip-${app.key}`).w(18).h(28).flex_none().items_center().justify_center().rounded(5)
      .text_size(13).text_color(t.dim).cursor_grab()
      .hover((s) => s.bg(t.raised).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); on.dragStart(index, cx); })
      .on_click(stop)
      .child("⋮⋮"))
    .child(appIcon(app, t))
    .child(div().flex_1().min_w(0).truncate().text_size(14).text_color(t.foreground).child(app.name))
    .child(h_flex().id(`ow-remove-${app.key}`).size(22).flex_none().items_center().justify_center().rounded(5)
      .text_size(13).text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.raised).text_color(t.foreground))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); on.remove(index, cx); })
      .child("×"))
    .child(div().w(26).flex_none().text_right().whitespace_nowrap().text_size(13).text_color(t.dim).child(index < 9 ? `⌘${index + 1}` : ""));
}
