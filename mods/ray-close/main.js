// Asks before a pane or a tab is closed: closing ends its terminals.
// Opened as a dialog with props { kind: "pane", pane } or { kind: "tab", tab }
// (ids resolved by the opener: the dialog itself holds the focus).
// A kept sub-agent (a terminal with a live parent) can go back under its
// parent instead, still running. Enter closes, P parks, N or Esc cancels.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, theme, panes, terminals, spaces } from "herdr";
import { tr } from "./i18n/i18n.js";

const paneName = (p) => p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || p.mod || tr("shell");

export default class Close extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  target() {
    const p = props() ?? {};
    const all = panes();
    const mine = p.kind === "tab" ? all.filter((x) => x.tab === p.tab) : all.filter((x) => x.pane === p.pane);
    const tab = p.kind === "tab" ? p.tab : mine[0]?.tab;
    const space = spaces().find((s) => (s.tabs ?? []).some((c) => c.id === tab));
    const terms = terminals();
    const parentOf = (addr) => {
      const up = terms.find((k) => k.address === addr)?.parent;
      return terms.find((k) => k.address === up && k.state === "live") ?? null;
    };
    const parents = mine.map((x) => x.terminal && parentOf(x.terminal));
    return {
      kind: p.kind === "tab" ? "tab" : "pane",
      mine,
      tab,
      tabName: space?.tabs.find((c) => c.id === tab)?.name ?? "",
      alone: all.filter((x) => x.tab === tab).length === mine.length,
      lastTab: (space?.tabs.length ?? 0) === 1,
      // Every pane here is a kept sub-agent: the whole target can go back.
      parent: mine.length > 0 && parents.every(Boolean) ? parents[0] : null,
    };
  }

  done() {
    closeOverlay(props().overlay);
  }

  // Not `close`: Herdr calls a view's close() whenever its overlay goes, Esc and Cancel too.
  confirm() {
    const g = this.target();
    this.done();
    // A pane alone in its tab goes as the tab: asked once, here.
    if (g.kind === "tab" || g.alone) run("tab.close", { id: g.tab, confirmed: true });
    else run("pane.close", { pane: g.mine[0]?.pane });
  }

  park() {
    const g = this.target();
    this.done();
    for (const x of g.mine) run("terminal.park", { terminal: x.terminal });
  }

  render() {
    const t = theme();
    const g = this.target();
    const ended = g.mine.filter((x) => x.terminal).length;
    const what = g.kind === "tab"
      ? tr('The {n} terminals of tab "{name}" will end.', { n: ended, name: g.tabName })
      : tr('"{name}" will end.', { name: g.mine[0] ? paneName(g.mine[0]) : "" });
    const button = (id, label, bg, fg, border, go) =>
      h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().border_color(border).bg(bg).text_color(fg).cursor_pointer()
        .hover((s) => s.opacity(0.88)).on_click(go).child(label);
    return v_flex().id("ray-close").track_focus(this.handle)
      .on_key_down((e, cx) => {
        const k = String(e.key).toLowerCase();
        if (k === "enter") this.confirm();
        else if (k === "escape" || k === "n") this.done();
        else if (k === "p" && g.parent) this.park();
        else return;
        cx.stop_propagation();
      })
      .size_full().min_h(0).p(18).gap(10).rounded(8).bg(t.popover).text_size(14)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(16).font_semibold().text_color(t.foreground).child(tr(g.kind === "tab" ? "Close tab?" : "Close pane?")))
        .child(div().text_size(12).text_color(t.dim).child("Esc")))
      .child(v_flex().flex_1().min_h(0).gap(4).text_color(t.muted)
        .child(div().child(what))
        .when(g.lastTab && (g.kind === "tab" || g.alone), (el) => el.child(div().child(tr("It is the last tab: its space closes too."))))
        .when(Boolean(g.parent), (el) => el.child(div().text_color(t.dim)
          .child(tr("Park keeps it running, under {parent}.", { parent: g.parent.name || g.parent.address })))))
      .child(h_flex().justify_end().gap(8).text_size(13)
        .child(button("no", `${tr("Cancel")} (N)`, t.raised, t.foreground, t.input, () => this.done()))
        .when(Boolean(g.parent), (el) => el.child(button("park", `${tr("Park")} (P)`, t.raised, t.foreground, t.input, () => this.park())))
        .child(button("yes", `${tr("Close")} (Enter)`, t.solid, t.solid_foreground, t.solid, () => this.confirm())));
  }
}
