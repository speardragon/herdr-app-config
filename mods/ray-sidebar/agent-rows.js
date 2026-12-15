// The rows under a space in the sidebar: its agents (and their sub-agents),
// then its plain terminals, hanging off one line that runs down from the
// space's avatar. `x` is where that line is, from the row's left edge.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, openOverlay } from "herdr";
import { openInDash } from "./cc-popup.js";
import { colorOf, MENU } from "./agent-color.js";
import { icon, kidStatus, statusMark, RANK, paneName } from "./agents.js";
import { tr } from "./i18n/i18n.js";

const AGENT_H = 32;
const SUB_H = 28;
const TICK = 9; // the stub from the line to a row

const lineColor = (t) => t.input ?? t.border;

// The row you are in is marked the way the pane you are in is: the accent as a
// hairline around it, over the plain selection gray. Every row has the hairline's
// room (clear when it isn't the one), so nothing shifts when focus moves.
const CLEAR = "#00000000";

// The strip left of a row that carries the line: `through` runs it past the
// row (more rows follow), `tick` adds the stub to this row.
function gutter(t, x, h, { through, tick }) {
  const mid = Math.floor(h / 2);
  return div().relative().w(x + TICK + 4).h(h).flex_none()
    .child(div().absolute().left(x).top(0).w(1).h(through ? h : mid).bg(lineColor(t)))
    .when(tick, (el) => el.child(div().absolute().left(x).top(mid).w(TICK).h(1).bg(lineColor(t))));
}

// On the row a dragged pane would split: the right half filled, where it will land.
const drop = (t) => div().absolute().top(0).bottom(0).right(0).w("50%").rounded(6).bg(`${t.accent}40`);

// The chevron that folds an agent's sub-agents; folded, their count too,
// colored by the most urgent one.
function fold(v, t, a, subs, listed) {
  const top = subs.map((s) => kidStatus(s.t, listed)).reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
  const open = !v.foldedAgents.has(a.address);
  return div().id(`fold-${a.address}`).h(18).px(3).gap(3).flex().items_center().rounded(4).text_size(12.5)
    .text_color(open ? t.dim : (t[top] ?? t.dim))
    .cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      v.toggleAgent(a.address);
      cx.notify();
    })
    .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
    .when(!open, (el) => el.child(String(subs.length)));
}

// The pin on a hovered line: opens the palette to mark the agent with a color
// (agent-color.js). A marked agent's line has that color, softly, behind it.
function pin(v, t, a, color) {
  return div().id(`pin-${a.address}`).flex_none().p(2).rounded(4).text_color(color ?? t.dim).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(tr("Mark with a color"))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      openOverlay({ mod: "ray-sidebar", kind: "popup", ...MENU, props: { colorMenu: a.address } });
    })
    .child(svg("mods/workspace-chrome/pin.svg").size(13));
}

// On a hovered kept sub-agent (one given a pane): parks it. The pane goes, it
// keeps running, and its logo goes back in its box (boxed).
function park(t, terminal) {
  return div().id(`park-${terminal}`).flex_none().p(2).rounded(4).text_color(t.dim).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(tr("Park: take its pane away, it keeps running"))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      run("terminal.park", { terminal });
    })
    .child(svg("mods/workspace-chrome/layers.svg").size(13));
}

// On a hovered parked sub-agent (no pane): keeps it, in a tab of its own.
function keep(t, terminal) {
  return div().id(`keep-${terminal}`).flex_none().p(2).rounded(4).text_color(t.dim).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(tr("Keep: give it a tab of its own"))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      run("terminal.keep", { terminal });
    })
    .child(svg("mods/ray-sidebar/keep.svg").size(13));
}

// o: { x, last, name, subs, listed, since (ms, 0: unknown), now }
// An idle agent's name: the text color a little dimmed, a light gray on dark themes.
const idleText = (t) => (/^#[0-9a-f]{6}$/i.test(t.foreground ?? "") ? `${t.foreground}B3` : t.muted);

// The terminal's address, as hc takes it.
const badge = (t, address) => div().flex_none().px(5).h(17).flex().items_center().rounded(5).bg(t.hover).text_size(12).text_color(t.muted).child(address);

export function agentRow(v, t, a, o) {
  const pic = icon(a.program, 16, t.foreground);
  const idle = a.status === "idle" && !a.focused;
  const hovered = v.hovered === a.address;
  const color = colorOf(a.address);
  return h_flex().id(`ag-${a.address}`).h(AGENT_H).flex_none().items_center()
    .when(!o.boxed, (el) => el.child(gutter(t, o.x, AGENT_H, { through: !o.last, tick: true })))
    .child(h_flex().id(`ag-pill-${a.address}`).relative().flex_1().min_w(0).h(AGENT_H - 1).px(6).gap(8).rounded(7).items_center()
      // Its color, softly; a little stronger when it is the one in view or under the pointer.
      .when(Boolean(color), (el) => el.bg(`${color}${a.focused ? "47" : "26"}`).hover((s) => s.bg(`${color}3D`)))
      .when(!color, (el) => el.when(a.focused, (x) => x.bg(t.selected)).hover((s) => s.bg(t.hover)))
      .border_1().border_color(a.focused || v.paneDrag?.into === a.pane ? t.accent : CLEAR)
      .cursor_pointer()
      .on_hover((on, cx) => {
        if (on) v.hovered = a.address;
        else if (v.hovered === a.address) v.hovered = null;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .on_mouse_down("left", (e) => v.pressPane(a.address, a.pane, e))
      .on_mouse_move((e, cx) => v.paneOver(a.pane, e, cx))
      .when(v.paneDrag?.into === a.pane, (el) => el.child(drop(t)))
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_1().min_w(0).truncate().text_color(idle ? idleText(t) : t.foreground).child(o.name))
      .when(o.subs.length > 0, (el) => el.child(fold(v, t, a, o.subs, o.listed)))
      .when(Boolean(o.map), (el) => el.child(o.map))
      .when(hovered, (el) => el.child(pin(v, t, a, color)))
      .when(!hovered, (el) => el.child(badge(t, a.address)))
      .child(statusMark(t, a.status, false, o.bg)));
}

// A parked sub-agent's logo: in a box of the text color (white on dark themes), the same 14px as a logo.
// - null without a logo: the row says (b) instead.
function boxed(t, logo) {
  if (!logo) return null;
  return div().size(14).flex_none().flex().items_center().justify_center().rounded(3)
    .border_1().border_color(t.foreground).child(logo);
}

// A sub-agent under its agent. o: { x, through, listed, shown, pane, mate }
// `mate`: no sub-agent but a pane split in a kept one's tab: nothing to park.
// `pane`: its pane once kept (terminal.keep). It stays here, its logo unboxed;
// a click goes to the pane instead of peeking.
export function subRow(v, t, s, o) {
  const k = s.t;
  // Parked (no pane): the logo smaller, in a box.
  const pic = o.pane ? icon(k.program, 14, t.foreground) : boxed(t, icon(k.program, 10, t.foreground));
  const on = k.address === o.shown || Boolean(o.pane?.focused);
  const hovered = v.hovered === k.address;
  return h_flex().id(`sub-${k.address}`).h(SUB_H).flex_none().items_center()
    .when(!o.boxed, (el) => el.child(gutter(t, o.x, SUB_H, { through: o.through, tick: false })))
    .child(h_flex().id(`sub-pill-${k.address}`).relative().flex_1().min_w(0).h(SUB_H - 1).pl(14).pr(7).rounded(7).items_center().text_size(14)
      .when(on, (el) => el.bg(t.raised))
      .cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_hover((over, cx) => {
        if (over) v.hovered = k.address;
        else if (v.hovered === k.address) v.hovered = null;
        cx.notify();
      })
      // Under its parent wherever that is: not a row to drag (tabGroup); with a pane, one to drop on another.
      .on_mouse_down("left", (e, cx) => { v.drag = null; if (o.pane) v.pressPane(k.address, o.pane.pane, e); cx.stop_propagation(); })
      .when(Boolean(o.pane), (el) => el.on_mouse_move((e, cx) => v.paneOver(o.pane.pane, e, cx))
        .when(v.paneDrag?.into === o.pane.pane, (x) => x.border_1().border_color(t.accent).child(drop(t))))
      .on_click(() => (o.pane ? run("pane.focus", { pane: o.pane.pane }) : run("terminal.peek", { terminal: k.address })))
      .children(s.lines.map((l) => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), (el) => el.border_l(1.5).border_color(lineColor(t)))
        .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6))))
      // Without a pane: running in the background, seen by peeking.
      .when(!o.pane && !pic, (el) => el.child(div().flex_none().mr(5).text_color(t.dim).child("(b)")))
      .when(Boolean(pic), (el) => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(paneName(o.pane, k) || o.tabName || k.name || k.template || k.program?.name || k.address))
      .when(Boolean(o.map), (el) => el.child(div().mr(6).child(o.map)))
      .when(!hovered, (el) => el.child(div().mr(6).child(badge(t, k.address))))
      .when(hovered && Boolean(o.pane) && !o.mate, (el) => el.child(div().mr(4).child(park(t, k.address))))
      .when(hovered && !o.pane, (el) => el.child(div().mr(4).child(keep(t, k.address))))
      .child(o.mate && busy(k.program) ? runDot(t) : statusMark(t, kidStatus(k, o.listed), true, o.bg)));
}

// A Claude Code sub-agent (cc-subs.js) under its agent: no terminal of its own,
// so a click opens its popup (cc-popup.js). o: { x, through, boxed, pane, program }
export function ccRow(v, t, s, o) {
  const c = s.cc;
  const key = `cc-${c.id}`;
  const pic = icon(o.program, 14, t.foreground);
  const state = c.status === "running" ? tr("running") : c.status === "failed" ? tr("failed") : tr("finished");
  return h_flex().id(key).h(SUB_H).flex_none().items_center()
    .when(!o.boxed, (el) => el.child(gutter(t, o.x, SUB_H, { through: o.through, tick: false })))
    .child(h_flex().id(`${key}-pill`).flex_1().min_w(0).h(SUB_H - 1).pl(14).pr(7).rounded(7).items_center().text_size(14)
      .cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .tooltip(tr("Claude Code sub-agent ({kind}, {model}): {state}", { kind: c.kind ?? "agent", model: c.model ?? "–", state }))
      .on_mouse_down("left", (_e, cx) => { v.drag = null; cx.stop_propagation(); })
      .on_click(() => openInDash(c.id))
      .children(s.lines.map((l) => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), (el) => el.border_l(1.5).border_color(lineColor(t)))
        .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), (el) => el.child(div().mr(8).opacity(0.7).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(c.status === "running" ? t.foreground : t.dim).child(c.name))
      .child(statusMark(t, c.status === "running" ? "working" : c.status === "failed" ? "blocked" : "done", true)));
}

// A terminal that runs no agent, under its space's agents: the terminal mark,
// what runs in it (or its tab's name, when given), and its folder. o: { x, last, boxed, tabName }
const leaf = (cwd) => (cwd ?? "").replace(/\/+$/, "").split("/").pop() || (cwd ? "/" : "");

/** A terminal that runs no agent is busy while something other than its shell is in front. */
export const busy = (program) => Boolean(program) && !program.agent && !program.shell;

// Running terminal: a dot, unlike the agent spinner. Corner of its icon, or on its own.
export const runDot = (t, corner = false) => div().size(7).flex_none().rounded(4).bg(t.done)
  .when(corner, (el) => el.absolute().right(-2).bottom(-2));

export function termRow(v, t, p, o) {
  const name = p.name || o.tabName || (p.program?.shell && p.program.name) || p.title || p.program?.name || tr("shell");
  return h_flex().id(`term-${p.pane}`).h(SUB_H).flex_none().items_center()
    .when(!o.boxed, (el) => el.child(gutter(t, o.x, SUB_H, { through: !o.last, tick: true })))
    .child(h_flex().id(`term-pill-${p.pane}`).relative().flex_1().min_w(0).h(SUB_H - 1).px(6).gap(8).rounded(7).items_center().text_size(14)
      .when(p.focused, (el) => el.bg(t.selected))
      .border_1().border_color(p.focused || v.paneDrag?.into === p.pane ? t.accent : CLEAR)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(busy(p.program), (el) => el.tooltip(p.title || p.program.name))
      .on_click(() => run("pane.focus", { pane: p.pane }))
      .on_mouse_down("left", (e) => v.pressPane(p.terminal, p.pane, e))
      .on_mouse_move((e, cx) => v.paneOver(p.pane, e, cx))
      .when(v.paneDrag?.into === p.pane, (el) => el.child(drop(t)))
      .child(div().relative().size(14).flex_none()
        .child(icon(p.program, 14, t.muted) ?? svg("mods/workspace-chrome/terminal.svg").size(14).flex_none().text_color(t.dim))
        .when(busy(p.program), (el) => el.child(runDot(t, true))))
      .child(div().flex_1().min_w(0).truncate().text_color(p.focused ? t.foreground : t.muted).child(name))
      .when(Boolean(o.map), (el) => el.child(o.map))
      .child(div().flex_none().max_w(110).truncate().text_size(12.5).text_color(t.dim).child(leaf(p.cwd))));
}

// The panes of one tab, when it has several: their rows in one soft box, so
// what shares a screen reads as one thing. The space's line reaches the box
// once, at its first row. rows: [{ el, h }] drawn with `boxed`.
export function tabBox(t, x, id, rows, last) {
  const h = rows.reduce((n, r) => n + r.h, 0);
  const mid = 5 + Math.floor(rows[0].h / 2);
  const ink = /^#[0-9a-f]{6}$/i.test(t.foreground ?? "") ? t.foreground : null;
  return h_flex().id(`tab-box-${id}`).h(h + 10).flex_none()
    .child(div().relative().w(x + TICK + 4).h(h + 10).flex_none()
      .child(div().absolute().left(x).top(0).w(1).h(last ? mid : h + 10).bg(lineColor(t)))
      .child(div().absolute().left(x).top(mid).w(TICK).h(1).bg(lineColor(t))))
    .child(v_flex().flex_1().min_w(0).h(h + 6).p(2).rounded(9).border_1()
      .bg(ink ? `${ink}12` : t.hover).border_color(ink ? `${ink}1C` : t.border)
      .children(rows.map((r) => r.el)));
}

// A kept sub-agent's tab, when it was split: its rows under their parent in the
// same soft box as tabBox. rows: [{ el, h }] drawn with `boxed`. o: { through, boxed }
export function subBox(t, x, id, rows, o) {
  const h = rows.reduce((n, r) => n + r.h, 0) + 6;
  const ink = /^#[0-9a-f]{6}$/i.test(t.foreground ?? "") ? t.foreground : null;
  return h_flex().id(`sub-box-${id}`).h(h).flex_none()
    .when(!o.boxed, (el) => el.child(gutter(t, x, h, { through: o.through, tick: false })))
    .child(v_flex().flex_1().min_w(0).h(h).p(2).rounded(9).border_1()
      .bg(ink ? `${ink}12` : t.hover).border_color(ink ? `${ink}1C` : t.border)
      .children(rows.map((r) => r.el)));
}

export const ROW_H = { agent: AGENT_H, sub: SUB_H, term: SUB_H };
