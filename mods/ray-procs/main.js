// The "Running" side panel: commands running in this computer's Herdr terminals,
// whether you typed them or an agent did (procs.js finds them). The list is on top,
// the picked one's output below, followed live; "Go" shows its terminal, "Stop"
// sends it Ctrl+C, "Expand" opens the output in a big dialog (props.view "big").
// - Polls only while a copy of this panel is on screen and the window is visible.
// - Agent output comes from the file the agent writes it to (Claude Code). An agent
//   that reads its commands through a pipe (Codex) has no output to show here.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, Scrollbar, InputState, Input } from "gpui-base";
import { agents, checking, closeOverlay, focused, layout, openOverlay, panes, pickFolder, props, run, settings, spaces, terminals, theme, window as appWindow } from "herdr";
import { launch, launched, close, recent, forgetRecent, tilde } from "./launch.js";
import { store, poll, readOutput, stop } from "./procs.js";
import { tr } from "./i18n/i18n.js";
import { runs } from "./highlight.js";

const TICK_MS = 1_000;
const POLL_MS = 2_000;
const MAX_LINES = 600;
const MAX_COMMAND = 600;
const ROW_H = 50;
const HEADER_H = 42;
const SPLIT_H = 7;
const MIN_LIST = 80;
const MIN_OUTPUT = 160;

function find(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) {
    const hit = find(c, id);
    if (hit) return hit;
  }
  return null;
}

// On screen: the side panel is open with this mod in its top or bottom half.
function shown() {
  if (appWindow()?.visible === false) return false;
  const root = layout();
  const panel = find(root, "panel");
  if (!panel || panel.hidden) return false;
  const top = find(panel, "panel-body")?.active;
  const low = find(panel, "panel-low");
  const ours = (id) => find(panel, id)?.content?.mod === "ray-procs";
  return (top && ours(top)) || (low && !low.hidden && low.active && ours(low.active));
}

// "Space · tab" for a terminal.
function whereOf(address) {
  const agent = agents().find((a) => a.address === address);
  if (agent) return [agent.space_name, agent.tab_name].filter(Boolean).join(" · ");
  const pane = panes().find((p) => p.terminal === address);
  const space = spaces().find((s) => (s.tabs ?? []).some((t) => t.id === pane?.tab));
  const tab = space?.tabs.find((t) => t.id === pane?.tab);
  return [space?.name, tab?.name].filter(Boolean).join(" · ") || address;
}

function elapsed(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return tr("{s}s", { s });
  const m = Math.floor(s / 60);
  if (m < 60) return tr("{m}m {s}s", { m, s: s % 60 });
  return tr("{h}h {m}m", { h: Math.floor(m / 60), m: m % 60 });
}

const short = (text) => (text.length > MAX_COMMAND ? `${text.slice(0, MAX_COMMAND)}…` : text);

export default class Procs extends View {
  init(_props, cx) {
    this.big = props()?.view === "big";
    this.selected = props()?.key ?? null; // a store item's key
    this.output = null; // { lines, error, source }
    this.reading = false;
    this.confirming = false;
    this.scroller = ScrollHandle.new();
    this.follow = true;
    this.height = 0; // the panel's height
    this.listH = Number(localStorage.getItem("list-height")) || null; // null: half
    this.drag = null;
    // The "+ Run" form: where, and what.
    this.composing = false;
    this.starting = false;
    this.launchError = null;
    this.waitFor = null; // a terminal just started: picked once its command shows up
    this.where = InputState.new({ placeholder: tr("Folder, e.g. ~/dev/app") });
    this.what = InputState.new({ placeholder: tr("Command, e.g. npm run dev") });
    this.where.on("submit", () => this.what.focus());
    this.what.on("submit", (_e, cx) => this.start(cx));
    if (checking()) return;
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    this.tick(cx);
  }

  tick(cx) {
    if (this.big ? appWindow()?.visible === false : !shown()) return;
    cx.spawn(async (cx) => {
      if (Date.now() - store.at >= POLL_MS) await poll();
      const started = this.waitFor && store.running.find((f) => f.address === this.waitFor);
      if (started) { this.pick(started.key); this.waitFor = null; }
      if (!this.big && !this.item() && store.running.length) this.pick(store.running[0].key);
      const item = this.item();
      if (item && !this.reading) {
        this.reading = true;
        try {
          const pos = this.scroller.offset?.();
          const view = this.scroller.viewport_size?.();
          const size = this.scroller.content_size?.();
          // Follow the end unless someone scrolled up.
          if (pos && view && size && size.height > 0) this.follow = pos.y + view.height >= size.height - 24;
          const out = await readOutput(item);
          const changed = JSON.stringify(out) !== JSON.stringify(this.output);
          this.output = out;
          if (changed && this.follow && out.lines?.length) this.scroller.scroll_to_item(Math.min(out.lines.length, MAX_LINES) - 1);
        } finally {
          this.reading = false;
        }
      }
      cx.notify();
    });
  }

  item() {
    if (!this.selected) return null;
    return store.running.find((f) => f.key === this.selected) ?? store.finished.find((f) => f.key === this.selected) ?? null;
  }

  pick(key) {
    if (key === this.selected) return;
    this.selected = key;
    this.output = null;
    this.follow = true;
    this.confirming = false;
  }

  goTo(item) {
    const agent = agents().find((a) => a.address === item.address);
    const pane = panes().find((p) => p.terminal === item.address);
    const space = spaces().find((s) => s.id === agent?.space) ?? spaces().find((s) => (s.tabs ?? []).some((t) => t.id === pane?.tab));
    if (space && !space.active) run("space.select", { id: space.id });
    if (agent) run("agent.focus", { terminal: item.address });
    else if (pane) run("pane.focus", { terminal: item.address });
    else run("terminal.peek", { terminal: item.address }); // a shell this panel started: no pane
  }

  expand(item) {
    const w = appWindow();
    const width = Math.max(640, Math.min(1200, Math.round((w?.width ?? 1400) * 0.8)));
    const height = Math.max(420, Math.min(860, Math.round((w?.height ?? 900) * 0.8)));
    openOverlay({ mod: "ray-procs", kind: "dialog", width, height, props: { view: "big", key: item.key } });
  }

  // ---- run a command ----------------------------------------------------------

  openForm(cx, entry = null) {
    this.composing = true;
    this.launchError = null;
    const cwd = entry?.cwd ?? (this.where.value().trim() || tilde(focused()?.cwd ?? terminals().find((k) => k.address === focused()?.terminal)?.cwd ?? "~"));
    this.where.set_value(cwd);
    this.what.set_value(entry?.command ?? "");
    this.what.focus();
    cx.notify();
  }

  start(cx, entry = null) {
    const cwd = entry?.cwd ?? this.where.value().trim();
    const command = entry?.command ?? this.what.value().trim();
    if (!command || this.starting) return;
    this.starting = true;
    this.launchError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.waitFor = await launch(cwd || "~", command, new Set(store.running.map((f) => f.address)));
        this.composing = false;
        this.what.set_value("");
      } catch (e) {
        this.launchError = String(e?.message ?? e);
      }
      this.starting = false;
      store.at = 0; // poll at once
      this.tick(cx);
      cx.notify();
    });
  }

  field(t, label, child) {
    return h_flex().gap(8).items_center()
      .child(div().w(44).flex_none().text_size(11.5).text_color(t.dim).child(label))
      .child(child);
  }

  form(t) {
    const mono = settings().font_family ?? "JetBrains Mono";
    const box = (el) => h_flex().flex_1().min_w(0).h(30).px(8).gap(6).items_center().rounded(7).border_1().border_color(t.border).bg(t.background)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(el);
    const recents = recent();
    return v_flex().flex_none().px(12).py(10).gap(8).border_b(1).border_color(t.border).bg(t.hover)
      .child(this.field(t, tr("Where"), h_flex().flex_1().min_w(0).gap(6)
        .child(box(Input.new(this.where).flex_1().h_full().text_size(12.5).text_color(t.foreground)))
        .child(this.button(t, "run-pick", tr("Choose…"), (_e, cx) => {
          cx.spawn(async (cx) => {
            const dir = await pickFolder({ prompt: tr("Run here") });
            if (dir) this.where.set_value(tilde(dir));
            this.what.focus();
            cx.notify();
          });
        }))))
      .child(this.field(t, tr("Command"), box(h_flex().flex_1().min_w(0).h_full().gap(6).items_center()
        .child(div().flex_none().text_color(t.dim).font_family(mono).text_size(12.5).child("$"))
        .child(Input.new(this.what).flex_1().h_full().font_family(mono).text_size(12.5).text_color(t.foreground)))))
      .when(Boolean(this.launchError), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(this.launchError)))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(tr("Runs in a hidden terminal; Enter starts it.")))
        .child(this.button(t, "run-cancel", tr("Cancel"), (_e, cx) => { this.composing = false; this.launchError = null; cx.notify(); }))
        .child(div().id("run-start").flex_none().px(10).h(24).flex().items_center().rounded(6).text_size(12).font_medium().cursor_pointer()
          .bg(t.accent).text_color(t.background).hover((s) => s.opacity(0.9))
          .on_click((_e, cx) => this.start(cx))
          .child(this.starting ? tr("Starting…") : `▶ ${tr("Run")}`)))
      .when(recents.length > 0, (el) => el.child(v_flex().gap(2).pt(2)
        .child(div().text_size(11).font_semibold().text_color(t.dim).child(tr("Recent")))
        .children(recents.map((r, i) => h_flex().id(`recent-${i}`).h(26).px(6).gap(8).items_center().rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.selected))
          .tooltip(tr("Click: fill in · ▶: run now"))
          .on_click((_e, cx) => { this.where.set_value(r.cwd); this.what.set_value(r.command); this.what.focus(); cx.notify(); })
          .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(12).text_color(t.foreground).child(r.command))
          .child(div().flex_none().max_w(120).truncate().text_size(11).text_color(t.dim).child(r.cwd))
          .child(div().id(`recent-run-${i}`).flex_none().px(5).rounded(4).text_size(11).text_color(t.accent).hover((s) => s.bg(`${t.accent}26`))
            .on_click((_e, cx) => { cx.stop_propagation(); this.start(cx, r); })
            .child("▶"))
          .child(div().id(`recent-x-${i}`).flex_none().px(4).rounded(4).text_size(11).text_color(t.dim).hover((s) => s.text_color(t.foreground))
            .tooltip(tr("Remove from recent"))
            .on_click((_e, cx) => { cx.stop_propagation(); forgetRecent(r); cx.notify(); })
            .child("✕"))))));
  }

  // ---- list -------------------------------------------------------------------

  row(t, item) {
    const done = Boolean(item.ended);
    const on = item.key === this.selected;
    const meta = [
      whereOf(item.address),
      done ? tr("finished {ago} ago", { ago: elapsed(Date.now() - item.ended) }) : elapsed(Date.now() - item.started),
      !done && item.cpu > 0 ? `CPU ${item.cpu}%` : null,
    ].filter(Boolean).join(" · ");
    return h_flex().id(`proc-${item.key}`).h(ROW_H).flex_none().px(10).gap(10).items_center().rounded(8).cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .hover((s) => s.bg(on ? t.selected : t.hover))
      .on_click((_e, cx) => { this.pick(item.key); this.tick(cx); cx.notify(); })
      .child(div().size(8).flex_none().rounded(4).bg(done ? t.dim : item.kind === "agent" ? t.accent : t.done))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(div().truncate().font_family(settings().font_family ?? "JetBrains Mono").text_size(12.5)
          .text_color(done ? t.muted : t.foreground).child(item.command.split("\n")[0]))
        .child(h_flex().gap(6).items_center().min_w(0)
          .child(div().flex_none().px(5).h(16).flex().items_center().rounded(4).bg(t.hover).text_size(10.5).text_color(t.muted)
            .child(item.kind === "agent" ? tr("Agent") : tr("Me")))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(meta))));
  }

  section(t, title, items) {
    if (!items.length) return [];
    return [
      div().px(10).pt(10).pb(4).text_size(11.5).font_semibold().text_color(t.dim).child(`${title} ${items.length}`),
      ...items.map((item) => this.row(t, item)),
    ];
  }

  list(t) {
    const empty = !store.running.length && !store.finished.length;
    const rows = v_flex().id("procs-list").size_full().pl(6).pr(12).pb(8).overflow_y_scroll()
      .when(empty, (el) => el.child(v_flex().p(14).gap(6).text_size(12.5).text_color(t.dim)
        .child(store.at ? tr("Nothing is running in your terminals.") : tr("Looking…"))
        .child(div().text_size(11.5).child(tr("Commands you or an agent run show up here; click one to see its output.")))))
      .children(this.section(t, tr("Running"), store.running))
      .children(this.section(t, tr("Finished"), store.finished));
    return div().relative().flex_1().min_h(0).child(rows)
      .child(Scrollbar.vertical("procs-list").mode("always").absolute().inset_0());
  }

  // ---- output -----------------------------------------------------------------

  button(t, id, label, onClick, danger = false) {
    return div().id(id).flex_none().px(8).h(24).flex().items_center().rounded(6).text_size(12).cursor_pointer()
      .text_color(danger ? t.blocked : t.muted).bg(danger ? `${t.blocked}1f` : t.hover)
      .hover((s) => s.text_color(danger ? t.blocked : t.foreground).bg(danger ? `${t.blocked}33` : t.selected))
      .on_click(onClick).child(label);
  }

  actions(t, item) {
    const done = Boolean(item.ended);
    const mine = launched()[item.address];
    return h_flex().flex_none().gap(6).items_center()
      .when(done && Boolean(mine), (el) => el
        .child(this.button(t, "proc-rerun", `↻ ${tr("Run again")}`, (_e, cx) => this.start(cx, { cwd: tilde(mine.cwd), command: item.command })))
        .child(this.button(t, "proc-close", tr("Close terminal"), (_e, cx) => {
          cx.spawn(async (cx) => { await close(item.address); store.finished = store.finished.filter((f) => f.address !== item.address); cx.notify(); });
        })))
      .child(this.button(t, "proc-go", tr("Go to terminal"), () => { this.goTo(item); if (this.big) closeOverlay(props().overlay); }))
      .when(!done, (el) => el.child(this.button(t, "proc-stop", this.confirming ? tr("Stop it?") : tr("Stop"), (_e, cx) => {
        if (!this.confirming) {
          this.confirming = true;
          cx.notify();
          return;
        }
        this.confirming = false;
        stop(item);
        cx.notify();
      }, true)));
  }

  meta(item) {
    const done = Boolean(item.ended);
    return [
      whereOf(item.address),
      done ? tr("finished {ago} ago", { ago: elapsed(Date.now() - item.ended) }) : tr("running for {time}", { time: elapsed(Date.now() - item.started) }),
      !done && item.cpu > 0 ? `CPU ${item.cpu}%` : null,
      `pid ${item.pid}`,
      this.output?.source === "terminal" ? tr("terminal screen") : null,
    ].filter(Boolean).join(" · ");
  }

  // Shared by the panel and the big view (same mod, same localStorage).
  wrapping() {
    return localStorage.getItem("wrap") !== "0";
  }

  wrapButton(t, id) {
    const on = this.wrapping();
    return div().id(id).flex_none().px(8).h(24).flex().items_center().gap(4).rounded(6).text_size(12).cursor_pointer()
      .text_color(on ? t.foreground : t.muted).bg(on ? t.selected : t.hover)
      .hover((s) => s.text_color(t.foreground))
      .tooltip(on ? tr("Long lines wrap (click: scroll sideways)") : tr("Long lines scroll sideways (click: wrap)"))
      .on_click((_e, cx) => { localStorage.setItem("wrap", on ? "0" : "1"); cx.notify(); })
      .child(`↩ ${tr("Wrap")}`);
  }

  line(t, text, i, size, wrap) {
    const parts = runs(t, text);
    const span = (r) => div().when(Boolean(r.color), (el) => el.text_color(r.color)).when(Boolean(r.bold), (el) => el.font_semibold())
      .when(!wrap, (el) => el.whitespace_nowrap()).child(r.text || " ");
    if (parts.length === 1) return span(parts[0]).id(`line-${i}`).min_h(size + 4).flex_none().when(wrap, (el) => el.w_full());
    return div().id(`line-${i}`).min_h(size + 4).flex_none().flex().when(wrap, (el) => el.w_full().flex_wrap()).children(parts.map(span));
  }

  lines(t, size) {
    const out = this.output;
    const lines = out?.lines?.slice(-MAX_LINES) ?? [];
    const wrap = this.wrapping();
    const note = !out ? tr("Reading…")
      : out.error ? out.error
        : out.source === "pipe" ? tr("This agent reads its commands' output through a pipe, so it can't be shown here.")
          : !lines.length ? tr("No output yet.") : null;
    // Room on the right and bottom so the scrollbars never cover text.
    const area = v_flex().id("proc-output").size_full().pt(10).pl(10).pr(16).pb(wrap ? 10 : 16)
      .font_family(settings().font_family ?? "JetBrains Mono").text_size(size).text_color(t.foreground)
      .when(wrap, (el) => el.overflow_y_scroll()).when(!wrap, (el) => el.overflow_scroll().items_start())
      .track_scroll(this.scroller)
      .when(Boolean(note), (el) => el.child(div().text_color(t.dim).child(note)))
      .children(lines.map((l, i) => this.line(t, l, i, size, wrap)));
    return div().relative().flex_1().min_h(0).rounded(8).overflow_hidden().bg(t.background).border_1().border_color(t.border)
      .child(area)
      .child((wrap ? Scrollbar.vertical("proc-output") : Scrollbar.new("proc-output")).mode("always").absolute().inset_0());
  }

  // The panel's bottom half: the picked command and its output.
  outputPane(t, item) {
    if (!item) {
      return v_flex().flex_1().min_h(0).items_center().justify_center().text_size(12.5).text_color(t.dim)
        .child(store.running.length || store.finished.length ? tr("Pick a command above to see its output.") : "");
    }
    return v_flex().flex_1().min_h(0).px(12).pt(10).pb(10).gap(8)
      .child(div().flex_none().px(10).py(7).rounded(8).bg(t.hover).font_family(settings().font_family ?? "JetBrains Mono").text_size(12)
        .text_color(t.foreground).max_h(64).overflow_hidden().child(short(item.command)))
      .child(div().flex_none().text_size(11.5).text_color(t.dim).truncate().child(this.meta(item)))
      .child(h_flex().flex_none().gap(6).items_center()
        .child(this.actions(t, item))
        .child(div().flex_1())
        .child(this.wrapButton(t, "proc-wrap"))
        .child(this.button(t, "proc-expand", `⤢ ${tr("Expand")}`, () => this.expand(item))))
      .child(this.lines(t, 11.5));
  }

  // props.view "big": the output in a dialog. Esc or ✕ closes it.
  renderBig(t, item) {
    const close = () => closeOverlay(props().overlay);
    return v_flex().id("ray-procs-big").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().h(48).flex_none().px(14).gap(10).items_center().border_b(1).border_color(t.border)
        .child(svg("mods/ray-procs/procs.svg").size(15).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().font_family(settings().font_family ?? "JetBrains Mono").text_size(13)
          .child(item ? item.command.split("\n")[0] : tr("This command is gone.")))
        .when(Boolean(item), (el) => el.child(this.actions(t, item)))
        .child(this.wrapButton(t, "proc-wrap-big"))
        .child(div().id("procs-close").size(28).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(tr("Close (Esc)")).on_click(close).child("✕")))
      .when(Boolean(item), (el) => el
        .child(div().flex_none().px(16).pt(8).text_size(12).text_color(t.dim).truncate().child(this.meta(item)))
        .child(v_flex().flex_1().min_h(0).p(12).child(this.lines(t, 13))));
  }

  // About what form() takes: its rows, the error line, the recent runs.
  formHeight() {
    if (!this.composing) return 0;
    const n = recent().length;
    return 121 + (this.launchError ? 26 : 0) + (n ? 26 + n * 28 : 0);
  }

  // The list's height: dragged, kept within room for both halves.
  listHeight() {
    const room = Math.max(0, this.height - HEADER_H - SPLIT_H - this.formHeight());
    const want = this.listH ?? room / 2;
    return Math.round(Math.max(MIN_LIST, Math.min(want, room - MIN_OUTPUT)));
  }

  splitter(t) {
    return div().id("procs-split").h(SPLIT_H).flex_none().flex().items_center().justify_center().cursor_row_resize()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation();
        this.drag = { y: e.position.y, h: this.listHeight() };
      })
      .child(div().w_full().h(1).bg(this.drag ? t.accent : t.border));
  }

  endDrag() {
    if (!this.drag) return;
    this.drag = null;
    localStorage.setItem("list-height", String(this.listH));
  }

  render(_cx) {
    const t = theme();
    const item = this.item();
    if (this.big) return this.renderBig(t, item);
    if (this.selected && !item) this.selected = null;
    const zoom = settings().zoom || 1;
    return v_flex().id("ray-procs").size_full().min_h(0).rounded(10).overflow_hidden()
      .bg(t.popover).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .on_size_change((size, cx) => {
        const h = size.height / zoom;
        if (Math.abs(h - this.height) < 1) return;
        this.height = h;
        cx.notify();
      })
      .on_mouse_move((e, cx) => {
        if (!this.drag) return;
        if (e.pressed_button !== "left") { this.endDrag(); cx.notify(); return; }
        this.listH = this.drag.h + (e.position.y - this.drag.y) / zoom;
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => { this.endDrag(); cx.notify(); })
      .child(h_flex().h(HEADER_H).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(svg("mods/ray-procs/procs.svg").size(14).flex_none().text_color(t.muted))
        .child(div().flex_none().font_semibold().child(tr("Running commands")))
        .when(store.running.length > 0, (el) => el.child(div().px(6).h(18).flex().items_center().rounded(9).bg(t.hover).text_size(11.5).text_color(t.muted).child(String(store.running.length))))
        .child(div().flex_1())
        .child(div().id("run-new").flex_none().px(8).h(24).flex().items_center().gap(4).rounded(6).cursor_pointer().text_size(12).font_medium()
          .text_color(this.composing ? t.foreground : t.accent).bg(this.composing ? t.selected : `${t.accent}1a`).hover((s) => s.bg(`${t.accent}33`))
          .tooltip(tr("Run a command in a folder"))
          .on_click((_e, cx) => { if (this.composing) { this.composing = false; cx.notify(); } else this.openForm(cx); })
          .child(`+ ${tr("Run")}`))
        .child(div().text_size(11.5).text_color(store.error ? t.blocked : t.dim).when(Boolean(store.error), (el) => el.id("procs-error").tooltip(store.error))
          .child(store.error ? tr("Couldn't read") : tr("This computer"))))
      .when(this.composing, (el) => el.child(this.form(t)))
      .child(v_flex().when(this.height > 0, (el) => el.h(this.listHeight()).flex_none()).when(!this.height, (el) => el.flex_1()).min_h(0).child(this.list(t)))
      .child(this.splitter(t))
      .child(v_flex().flex_1().min_h(0).child(this.outputPane(t, item)));
  }
}
