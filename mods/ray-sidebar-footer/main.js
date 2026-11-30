import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, run, updates, layout } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// 레일 여부는 사이드바 너비로 판단 — 가장자리 드래그로 좁혀도 레일
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

export default class SidebarFooter extends View {
  render() {
    const t = theme();
    const settings = div().id("settings").relative().size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.settings"))
      .child(svg("mods/ray-sidebar-footer/settings.svg").size(15))
      .when(Boolean(updates().app.ready), el => el.child(div().absolute().top(4).right(4).size(6).rounded_full().bg(t.accent)));
    return h_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(10).items_center()
      .when(!narrow(), el => el.justify_end())
      .when(narrow(), el => el.justify_center())
      .child(settings);
  }
}
