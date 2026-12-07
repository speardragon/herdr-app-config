// Status-bar CPU and memory: a CPU sparkline and a memory bar. Click: Activity Monitor.
// props.view "divider" draws a separator between status-bar chips instead.
// - One `sh` every POLL_MS reads iostat (1s CPU sample), vm_stat and the swap; skipped
//   while the window is hidden.
// - Memory "used" counts what Activity Monitor does: app (anonymous − purgeable) + wired
//   + compressed.

import { View, div, PathBuilder } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, exec, props, theme, window as appWindow } from "herdr";
import { tr } from "./i18n/i18n.js";

const POLL_MS = 3_000;
const HISTORY = 24;
const SPARK_W = 40;
const SPARK_H = 14;
const BAR_W = 40;

const GREEN = "#98C379";
const YELLOW = "#E5C07B";
const RED = "#E06C75";
const tone = (pct, warn, hot) => (pct >= hot ? RED : pct >= warn ? YELLOW : GREEN);

const READ = "iostat -n0 -c2 -w1 | tail -1; echo ---; vm_stat; echo ---; sysctl -n hw.memsize vm.swapusage";

const gb = (bytes) => (bytes / 1024 ** 3).toFixed(1);

function parse(out) {
  const [cpuPart, vmPart, sysPart] = out.split("---");
  const [us, sy, id] = cpuPart.trim().split(/\s+/).map(Number);
  const page = Number(/page size of (\d+)/.exec(vmPart)?.[1] ?? 16384);
  const pages = (name) => Number(new RegExp(`${name}:\\s+(\\d+)`).exec(vmPart)?.[1] ?? 0);
  const used = (pages("Anonymous pages") - pages("Pages purgeable") + pages("Pages wired down") + pages("Pages occupied by compressor")) * page;
  const [memsize, ...swapLine] = sysPart.trim().split("\n");
  const total = Number(memsize);
  const mb = (key) => Number(new RegExp(`${key} = ([\\d.]+)M`).exec(swapLine.join(" "))?.[1] ?? 0) * 1024 ** 2;
  return {
    cpu: Number.isFinite(id) ? Math.round(100 - id) : null,
    user: us,
    sys: sy,
    used,
    total,
    mem: total ? Math.round((used / total) * 100) : null,
    swapUsed: mb("used"),
    swapTotal: mb("total"),
  };
}

function spark(history, color) {
  const box = div().relative().w(SPARK_W).h(SPARK_H).flex_none();
  if (history.length < 2) return box;
  const step = SPARK_W / (HISTORY - 1);
  const pts = history.map((v, i) => [SPARK_W - (history.length - 1 - i) * step, 1 + (SPARK_H - 2) * (1 - v / 100)]);
  const [x0] = pts[0];
  let area = PathBuilder.fill().move_to(x0, SPARK_H);
  let line = PathBuilder.stroke(1.25).move_to(...pts[0]);
  for (const p of pts) area = area.line_to(...p);
  for (const p of pts.slice(1)) line = line.line_to(...p);
  area = area.line_to(SPARK_W, SPARK_H).close();
  const layer = (path, c) => window.paint_path(path.build(), c).absolute().top(0).left(0).w(SPARK_W).h(SPARK_H);
  return box.child(layer(area, `${color}2e`)).child(layer(line, color));
}

function bar(t, pct, color) {
  return div().w(BAR_W).h(5).flex_none().rounded(3).bg(`${t.foreground}1a`)
    .child(div().h_full().rounded(3).bg(color).w(Math.max(2, Math.round((BAR_W * pct) / 100))));
}

const label = (t, text) => div().text_size(10).font_semibold().text_color(t.dim).child(text);
const value = (t, pct) => div().w(30).flex_none().text_size(12).text_color(t.foreground).child(pct === null ? "–" : `${pct}%`);

export default class RaySys extends View {
  init(_props, cx) {
    // props.view "divider": a thin line between status-bar chips.
    this.divider = props()?.view === "divider";
    if (this.divider) return;
    this.history = [];
    this.now = null;
    this.busy = false;
    if (checking()) return;
    this.poll(cx);
    cx.timer.every(POLL_MS, (cx) => this.poll(cx));
  }

  poll(cx) {
    if (this.busy || appWindow()?.visible === false) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", ["-c", READ], { timeout: 10_000 });
        if (r.code !== 0) return;
        const now = parse(r.stdout);
        this.now = now;
        if (now.cpu !== null) this.history = [...this.history, now.cpu].slice(-HISTORY);
        cx.notify();
      } catch {
        // A missed sample just leaves the last one up.
      } finally {
        this.busy = false;
      }
    });
  }

  tooltip() {
    const n = this.now;
    if (!n) return tr("Reading CPU and memory…");
    return [
      tr("CPU {pct}% · user {user}% · system {sys}%", { pct: n.cpu, user: n.user, sys: n.sys }),
      tr("Memory {used} / {total} GB ({pct}%)", { used: gb(n.used), total: gb(n.total), pct: n.mem }),
      n.swapTotal ? tr("Swap {used} / {total} GB", { used: gb(n.swapUsed), total: gb(n.swapTotal) }) : null,
      tr("Click to open Activity Monitor"),
    ].filter(Boolean).join("\n");
  }

  render() {
    const t = theme();
    if (this.divider) {
      return h_flex().size_full().items_center().justify_center().bg(t.chrome).border_t(1).border_color(t.border)
        .child(div().w(1).h(14).bg(`${t.foreground}33`));
    }
    const cpu = this.now?.cpu ?? null;
    const mem = this.now?.mem ?? null;
    return h_flex().id("ray-sys").size_full().px(10).gap(8).items_center().justify_center()
      .bg(t.chrome).border_t(1).border_color(t.border).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(this.tooltip())
      .on_click(() => exec("open", ["-a", "Activity Monitor"]).catch(() => {}))
      .child(h_flex().gap(5).items_center()
        .child(label(t, "CPU"))
        .child(spark(this.history, tone(cpu ?? 0, 60, 85)))
        .child(value(t, cpu)))
      .child(h_flex().gap(5).items_center()
        .child(label(t, "MEM"))
        .child(mem === null ? bar(t, 0, t.dim) : bar(t, mem, tone(mem, 75, 90)))
        .child(value(t, mem)));
  }
}
