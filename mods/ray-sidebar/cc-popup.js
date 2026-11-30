// The popup a Claude Code sub-agent's row opens (cc-subs.js): what it was
// asked, its tool calls, its last words, read from its transcript every 2s
// while it runs. Owned by the Sidebar copy the popup starts (see main.js).

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { appHome, exec, run, shared, closeOverlay, openOverlay, props } from "herdr";
import { statusMark, duration } from "./agents.js";
import { tr } from "./i18n/i18n.js";

export const CC_POPUP = { width: 480, height: 560 };
const POLL_MS = 2000;

// The dashboard's address for a sub-agent: no "/" (remote) or ":" (command args)
export const dashAddress = (id) => `cc~${id}`;

// agent-dash on one sub-agent
// - a new window takes the scope from its props; one already open gets the command
//   (a command sent right after mod.open reaches an existing copy, not the one starting)
export function openInDash(id) {
  openOverlay({ mod: "agent-dash", kind: "window", key: "agent-dash", width: 0.86, height: 0.86, props: { scope: dashAddress(id) } });
  run(`agent-dash.scope:${dashAddress(id)}`);
}

export class CcPopup {
  constructor(p, cx) {
    this.p = p; // { parent, pane, id, file, name }
    this.d = null;
    this.busy = false;
    this.scroll = ScrollHandle.new();
    this.read(cx);
    cx.timer.every(POLL_MS, (cx) => {
      if (this.entry()?.status === "running" || !this.d) this.read(cx);
      else cx.notify(); // the elapsed time
    });
  }

  // Its line in the sidebar's list (status, times), kept current by the sidebar
  entry() {
    return (shared("ray.cc.subs")?.[this.p.parent] ?? []).find((s) => s.id === this.p.id) ?? this.last ?? null;
  }

  read(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python3", [`${appHome()}/mods/ray-sidebar/bin/cc-subs.py`, "--detail", this.p.file], { timeout: 10000 });
        const first = !this.d;
        this.d = JSON.parse(r.stdout || "{}");
        // Opens at the task, not wherever the first long layout left the body
        if (first) this.scroll.scroll_to_item(0);
      } catch {
        // keeps what it had
      }
      this.busy = false;
      cx.notify();
    });
  }

  close() {
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  render(t) {
    const e = this.entry();
    if (e) this.last = e;
    const d = this.d ?? {};
    const status = e?.status ?? "done";
    const mark = status === "running" ? "working" : status === "failed" ? "blocked" : "done";
    const started = e?.started ?? 0;
    const elapsed = started ? duration((e?.ended ?? Date.now()) - started) : "";
    const meta = [e?.kind, e?.model, elapsed].filter(Boolean).join(" · ");
    const calls = [...(d.calls ?? [])].reverse();
    const section = (label, extra) => h_flex().gap(6).items_center().text_size(12).font_semibold().text_color(t.dim)
      .child(label).when(Boolean(extra), (el) => el.child(div().font_normal().child(extra)));
    const button = (id, label, fn) => div().id(id).h(28).px(10).rounded(6).flex().items_center().text_size(13)
      .bg(t.raised).text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(fn).child(label);
    // A popup sizes to its contents: a fixed height gives the scrolling body its room
    return v_flex().w_full().h(CC_POPUP.height).bg(t.popover ?? t.chrome).text_color(t.foreground).text_size(13.5)
      .child(v_flex().px(14).pt(12).pb(10).gap(3).flex_none().border_b(1).border_color(t.border)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(14.5).child(this.p.name))
          .child(statusMark(t, mark, false)))
        .child(div().text_size(12.5).text_color(t.dim).child(meta || tr("Claude Code sub-agent"))))
      .child(v_flex().id("cc-body").track_scroll(this.scroll).flex_1().min_h(0).px(14).py(10).gap(12).overflow_y_scrollbar()
        .child(v_flex().gap(5)
          .child(section(tr("Task")))
          .child(div().max_h(120).overflow_hidden().text_color(t.muted).child(d.task || "…")))
        .child(v_flex().gap(4)
          .child(section(tr("Tool calls"), String(d.count ?? 0)))
          .when(!calls.length, (el) => el.child(div().text_color(t.dim).child(this.d ? tr("No calls yet") : "…")))
          .children(calls.map((c, i) => h_flex().id(`cc-call-${i}`).h(22).gap(8).items_center()
            .child(c.state === "run"
              ? svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)
              : div().w(11).flex_none().text_size(11).text_color(c.state === "err" ? t.blocked : t.dim).child(c.state === "err" ? "✕" : "✓"))
            .child(div().flex_none().font_semibold().text_size(12.5).child(c.name))
            .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(c.target)))))
        .when(Boolean(d.words), (el) => el.child(v_flex().gap(5)
          .child(section(tr("Last message")))
          .child(div().text_color(t.muted).child(d.words)))))
      .child(h_flex().px(14).py(10).gap(8).flex_none().justify_end().border_t(1).border_color(t.border)
        .child(button("cc-parent", tr("Go to its agent"), () => { run("pane.focus", { pane: this.p.pane }); this.close(); }))
        .child(button("cc-dash", tr("Open in agent-dash"), () => { openInDash(this.p.id); this.close(); })));
  }
}
