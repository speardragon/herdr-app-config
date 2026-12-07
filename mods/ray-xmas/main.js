// Christmas for ray-theme: a toggle in the status bar builds layouts/ray-xmas.json
// from layouts/ray-theme.json (so it never drifts from it) and switches to it.
// Three shapes, by props().view:
// - "toggle": the status-bar tree. Also takes the commands on / off / toggle.
// - "snow": a floating tree button (click: off). A floating block isn't clipped
//   like a layout block, so its flakes overflow over the whole window; they take
//   no clicks. A window overlay would do the same but takes the layout's clicks.
// - "lights": a strip of twinkling bulbs.
// Motion is native (transition, loop); the one timer only starts flakes again.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, exec, nextCommand, notify, placement, props, readTextFile, run, theme, window as appWindow, writeTextFile } from "herdr";

const BASE = "ray-theme";
const XMAS = "ray-xmas";
const here = (file) => `mods/ray-xmas/${file}`;

// ---- The layout -------------------------------------------------------------

const COLORS = { accent: "#e5534b", chrome: "#11241ed9", background: "#0f1c244d" };
const block = (id, px, view) => ({ id, type: "block", size: { px }, min: px, max: px, resizable: false, content: { mod: "ray-xmas", props: { view } } });

function find(node, id) {
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const hit = find(child, id);
    if (hit) return hit;
  }
  return null;
}

function after(parent, id, node) {
  const at = parent.children.findIndex((c) => c.id === id);
  parent.children.splice(at + 1, 0, node);
}

/** ray-theme's tree with the Christmas look and blocks. */
function dress(base) {
  const root = JSON.parse(JSON.stringify(base));
  delete root.cloned_from;
  root.colors = { ...root.colors, ...COLORS };
  root.background = { image: here("scene.png"), fit: "cover" };
  const sidebar = find(root, "sidebar");
  const work = find(root, "work");
  if (sidebar) after(sidebar, "brand", block("xmas-lights-side", 18, "lights"));
  if (work) after(work, "tabs", block("xmas-lights", 18, "lights"));
  const brand = find(root, "brand");
  if (brand?.content) brand.content.props = { ...brand.content.props, logo: here("herdr-santa.png"), logo_size: 24 };
  const toggle = find(root, "xmas");
  if (toggle) toggle.content.props = { view: "toggle", on: true };
  root.floating = [...(root.floating ?? []), { id: "xmas-snow", content: { mod: "ray-xmas", props: { view: "snow" } }, edge: "left", align: "end" }];
  return root;
}

async function build() {
  const dir = `${appHome()}/layouts`;
  const base = JSON.parse(await readTextFile(`${dir}/${BASE}.json`));
  const text = `${JSON.stringify(dress(base), null, 2)}\n`;
  const old = (await readTextFile(`${dir}/${XMAS}.json`).catch(() => null)) ?? null;
  if (old === text) return;
  // writeTextFile refuses a file Herdr itself touched since: write beside it, then move.
  const tmp = `${dir}/.${XMAS}.${Date.now()}.tmp`;
  await writeTextFile(tmp, text, null);
  const r = await exec("mv", ["-f", tmp, `${dir}/${XMAS}.json`]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "could not write the layout");
}

async function turn(on) {
  try {
    if (on) await build();
    run("layout.switch", { name: on ? XMAS : BASE });
  } catch (e) {
    notify({ title: "Christmas theme", body: String(e?.message ?? e), level: "error" });
  }
}

// ---- Snow -------------------------------------------------------------------

// The button can't know the window's size: flakes cover this much, from its corner.
const FIELD_W = 2100;
const FIELD_H = 1300;
const FLAKES = 84;
const TICK_MS = 1000;
const rnd = (a, b) => a + Math.random() * (b - a);

// A flake falls from y0 to below the window in `dur` ms, then starts over
// under a new key (a new element starts at the top without animating back up).
function reset(f, height, y0 = -24) {
  f.key = (f.key ?? 0) + 1;
  f.x = rnd(0, FIELD_W);
  f.crystal = Math.random() < 0.16;
  f.size = f.crystal ? rnd(9, 14) : rnd(2, 5);
  f.alpha = rnd(0.45, 0.95);
  f.sway = rnd(4, 14);
  f.swayMs = rnd(2600, 5200);
  f.y0 = y0;
  f.dur = Math.round(((height + 24 - y0) / rnd(28, 70)) * 1000);
  f.falling = false;
  f.end = 0;
}

function flake(f, i, height) {
  const mark = f.crystal
    ? svg(here("flake.svg")).size(f.size).text_color("#ffffff").opacity(f.alpha * 0.8)
    : div().size(f.size).rounded(f.size).bg("#ffffff").opacity(f.alpha);
  return div().id(`flake-${i}-${f.key}`).absolute().left(f.x).top(f.falling ? height + 24 : f.y0)
    .transition("top", { duration: f.dur, easing: "linear" })
    .child(div().absolute().top(0).loop("left", { from: -f.sway, to: f.sway, period: f.swayMs }).child(mark));
}

// ---- Lights -----------------------------------------------------------------

const BULBS = ["#ff5a52", "#ffd166", "#5fd38d", "#6fb7ff"];
const BULB_GAP = 30;

function lights(t, width) {
  const count = Math.max(0, Math.floor((width - 12) / BULB_GAP));
  return div().relative().size_full().overflow_hidden()
    .child(div().absolute().left(0).right(0).top(4).h(1).bg("#2c5a41"))
    .children(Array.from({ length: count }, (_, i) => {
      const color = BULBS[i % BULBS.length];
      return div().absolute().left(12 + i * BULB_GAP).top(i % 2 ? 5 : 3)
        .child(div().ml(2).w(3).h(3).bg("#2c5a41"))
        .child(div().w(7).h(9).rounded(4).bg(color).loop("opacity", { from: 0.3, to: 1, period: 1100 + (i % 5) * 330 }));
    }));
}

export default class Xmas extends View {
  init(_props, cx) {
    this.view = props()?.view ?? "toggle";
    if (this.view === "toggle") {
      cx.spawn(async () => {
        for (;;) {
          const command = await nextCommand();
          if (command === "on") turn(true);
          else if (command === "off") turn(false);
          else if (command === "toggle") turn(!props()?.on);
        }
      });
    }
    if (this.view === "snow") {
      this.fill(FIELD_H);
      cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    }
    if (this.view === "lights") this.width = 0;
  }

  // The first flakes start all over the window, not in one row at the top.
  fill(height) {
    this.height = height;
    this.flakes = Array.from({ length: FLAKES }, () => {
      const f = {};
      reset(f, height, rnd(-24, height));
      return f;
    });
  }

  tick(cx) {
    if (!this.height || appWindow()?.visible === false) return;
    const now = Date.now();
    let changed = false;
    for (const f of this.flakes) {
      if (!f.falling) {
        f.falling = true;
        f.end = now + f.dur;
        changed = true;
      } else if (now >= f.end) {
        reset(f, this.height);
        changed = true;
      }
    }
    if (changed) cx.notify();
  }

  render() {
    const t = theme();
    if (this.view === "snow") {
      // Where the field starts from the button, by the edge it sits on (people can drag it).
      const at = placement() ?? { edge: "bottom", align: "end", vertical: false };
      const across = at.vertical ? (at.edge === "right" ? "end" : "start") : at.align;
      const down = at.vertical ? at.align : at.edge === "top" ? "start" : "end";
      const from = (side, span) => (side === "start" ? -60 : side === "center" ? -span / 2 : 60 - span);
      return div().id("xmas-snow").relative().size(24).flex().items_center().justify_center().cursor_pointer()
        .tooltip("Christmas theme: on (click to turn off)")
        .on_click(() => turn(false))
        .child(svg(here("tree.svg")).size(17).text_color("#5fd38d"))
        .child(div().absolute().left(from(across, FIELD_W)).top(from(down, FIELD_H))
          .children(this.flakes.map((f, i) => flake(f, i, this.height))));
    }
    if (this.view === "lights") {
      return div().id("xmas-lights").size_full().bg(t.chrome)
        .on_size_change(({ width }, cx) => {
          if (Math.abs(width - this.width) < BULB_GAP) return;
          this.width = width;
          cx.notify();
        })
        .child(lights(t, this.width));
    }
    const on = Boolean(props()?.on);
    return h_flex().id("xmas-toggle").size_full().items_center().justify_center().bg(t.chrome).border_t(1).border_color(t.border).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(on ? "Christmas theme: on (click to turn off)" : "Christmas theme (click to turn on)")
      .on_click(() => turn(!on))
      .child(svg(here("tree.svg")).size(15).flex_none().text_color(on ? "#5fd38d" : t.dim));
  }
}
