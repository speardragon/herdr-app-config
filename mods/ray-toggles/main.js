// Which tab-bar panel buttons and status-bar chips show: a popup from the status
// bar (workspace-status-big). The hidden ones are ids in shared("ray.menus.hidden");
// the mods that draw them read it:
// - "tab:<panel id>": tabs-big leaves the button out (its key still opens the panel).
// - "bar:branch|locale|prompts|keys": workspace-status-big leaves the chip out.
// - "bar:jenkins": ray-jenkins draws no chip (it still watches the builds).
// - "bar:sys|sync|xmas": workspace-status-big narrows the layout block to 1px.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, shared, setShared } from "herdr";
import { tr } from "./i18n/i18n.js";

const KEY = "ray.menus.hidden";

const TABS = [
  { id: "tab:files", label: "Files", icon: "mods/tabs-big/icons/files.svg", color: true },
  { id: "tab:changes", label: "Changes", icon: "mods/tabs-big/icons/changes.svg", color: true },
  { id: "tab:procs", label: "Running commands", icon: "mods/tabs-big/icons/procs.svg", color: true },
  { id: "tab:builds", label: "Jenkins", icon: "mods/ray-jenkins/jenkins.svg", color: true },
  { id: "tab:prs", label: "PRs", icon: "mods/tabs-big/icons/prs.svg", color: true },
  { id: "tab:sessions", label: "Sessions", icon: "mods/tabs-big/icons/sessions.svg", color: true },
  { id: "tab:notes", label: "Notes", icon: "mods/tabs-big/icons/notes.svg", color: true },
  { id: "tab:chat", label: "Chat", icon: "mods/tabs-big/icons/chat.svg", color: true },
  { id: "tab:mods", label: "Mods", icon: "mods/tabs-big/icons/mods.svg", color: true },
];

const BAR = [
  { id: "bar:branch", label: "Branch", icon: "mods/workspace-chrome/branch.svg" },
  { id: "bar:locale", label: "Language", icon: "mods/ray-locale/globe.svg" },
  { id: "bar:prompts", label: "Prompts", icon: "mods/ray-prompts/icons/sparkles.svg" },
  { id: "bar:keys", label: "Keyboard", icon: "mods/ray-keys/icons/keyboard.svg" },
  { id: "bar:jenkins", label: "Jenkins", icon: "mods/ray-jenkins/jenkins.svg", color: true },
  { id: "bar:sys", label: "CPU · Memory", icon: "mods/workspace-chrome/monitor.svg" },
  { id: "bar:sync", label: "Config sync", icon: "mods/workspace-chrome/settings.svg" },
  { id: "bar:xmas", label: "Christmas theme", icon: "mods/ray-xmas/tree.svg" },
];

const hidden = () => new Set(shared(KEY) ?? []);

export default class Toggles extends View {
  flip(id, cx) {
    const off = hidden();
    if (!off.delete(id)) off.add(id);
    setShared(KEY, [...off]);
    cx.notify();
  }

  row(t, item, off) {
    const on = !off.has(item.id);
    return h_flex().id(`toggle-${item.id}`).h(32).px(8).gap(9).items_center().rounded(8).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.flip(item.id, cx))
      .child(div().flex_none().when(!on, (el) => el.opacity(0.4))
        .child(item.color ? image(item.icon).size(15) : svg(item.icon).size(14).text_color(t.muted)))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(on ? t.foreground : t.dim).child(tr(item.label)))
      .child(h_flex().flex_none().w(28).h(16).px(2).items_center().rounded(8).bg(on ? t.accent : t.border)
        .when(on, (el) => el.justify_end())
        .child(div().size(12).rounded(6).bg(on ? t.background : t.dim)));
  }

  column(t, title, items, off) {
    return v_flex().flex_1().min_w(0).gap(1)
      .child(div().px(8).pb(4).text_size(11).font_semibold().text_color(t.dim).child(title))
      .children(items.map((item) => this.row(t, item, off)));
  }

  render() {
    const t = theme();
    const off = hidden();
    return v_flex().id("ray-toggles").size_full().bg(t.popover).text_color(t.foreground)
      .child(h_flex().flex_none().h(40).px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(h_flex().size(22).flex_none().items_center().justify_center().rounded(6).bg(`${t.accent}26`).text_color(t.accent).child(svg("mods/ray-toggles/sliders.svg").size(12)))
        .child(div().flex_1().text_size(13).font_semibold().child(tr("Show in the bars")))
        .when(off.size > 0, (el) => el.child(div().id("show-all").px(8).h(24).flex().items_center().rounded(6).cursor_pointer().text_size(12)
          .text_color(t.accent).bg(`${t.accent}1a`).hover((s) => s.bg(`${t.accent}33`))
          .on_click((_e, cx) => { setShared(KEY, []); cx.notify(); })
          .child(tr("Show all")))))
      .child(h_flex().flex_none().p(10).gap(10).items_start()
        .child(this.column(t, tr("Tab bar"), TABS, off))
        .child(div().w(1).self_stretch().bg(t.border))
        .child(this.column(t, tr("Status bar"), BAR, off)))
      .child(h_flex().flex_none().h(28).px(14).items_center().border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
        .child(tr("A hidden panel still opens with its key."))
        .child(div().flex_1()).child("esc"));
  }
}
