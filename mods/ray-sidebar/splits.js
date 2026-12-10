// How each tab's panes are split, drawn as a tiny map on a pane's row
// (minimap): the tab's shape, with that row's pane filled in.
// The split tree isn't in the mod API: read from herdr-core's saved doc,
// so only this computer's tabs have one.

import { div } from "gpui-kit";
import { home, readTextFile } from "herdr";
import { tr } from "./i18n/i18n.js";

const DOC = ".local/state/herdr-core/default/docs.json";
const POLL_MS = 3000; // a divider dragged changes weights, nothing else tells
const W = 20;
const H = 14;
const GAP = 1;

const leaves = (node) => (node.children?.length ? node.children.flatMap(leaves) : [node]);

// node -> [{ terminal, x, y, w, h }] within the given box, by weight.
function cells(node, x, y, w, h) {
  const kids = node.children ?? [];
  if (!kids.length) return [{ terminal: node.content?.terminal ?? null, x, y, w, h }];
  if (node.type !== "row" && node.type !== "column") return cells(kids[0], x, y, w, h);
  const across = node.type === "row";
  const total = kids.reduce((n, k) => n + (k.size?.weight ?? 1), 0) || 1;
  const room = (across ? w : h) - GAP * (kids.length - 1);
  let at = across ? x : y;
  return kids.flatMap((k) => {
    const len = Math.max(1, (room * (k.size?.weight ?? 1)) / total);
    const out = across ? cells(k, at, y, len, h) : cells(k, x, at, w, len);
    at += len + GAP;
    return out;
  });
}

export class Splits {
  constructor() {
    this.byTerminal = new Map(); // terminal -> its tab's root, tabs of several panes only
    this.at = 0;
    this.key = "";
    this.busy = false;
  }

  // Called often (the sidebar's tick): reads when panes came or went, else every POLL_MS.
  check(now, panes, cx) {
    const key = panes.map((p) => `${p.pane}:${p.tab}`).join(",");
    if (this.busy || (key === this.key && now - this.at < POLL_MS)) return;
    this.busy = true;
    this.key = key;
    this.at = now;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(`${home()}/${DOC}`);
        const next = new Map();
        for (const space of JSON.parse(text ?? "{}")["herdr-app"]?.value?.spaces ?? []) {
          for (const tab of space.tabs ?? []) {
            const all = leaves(tab.root ?? {});
            if (all.length > 1) for (const leaf of all) if (leaf.content?.terminal) next.set(leaf.content.terminal, tab.root);
          }
        }
        const same = next.size === this.byTerminal.size && [...next].every(([k, v]) => JSON.stringify(v) === JSON.stringify(this.byTerminal.get(k)));
        this.byTerminal = next;
        if (!same) cx.notify();
      } catch {
        // mid-write or a format this doesn't know: keep what was read last
      } finally {
        this.busy = false;
      }
    });
  }

  // The map for a terminal's row, or null when its tab has one pane.
  // A click takes the pane out of the split (`out`).
  map(t, terminal, out) {
    const root = this.byTerminal.get(terminal);
    if (!root) return null;
    return div().id(`split-map-${terminal}`).relative().w(W).h(H).flex_none().cursor_pointer()
      .hover((s) => s.opacity(0.7))
      .tooltip(tr("Split out: give this pane a tab of its own"))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); out(terminal, cx); })
      .children(cells(root, 0, 0, W, H).map((c) => div().absolute().left(c.x).top(c.y).w(c.w).h(c.h).rounded(1.5)
        .bg(c.terminal === terminal ? t.accent : `${t.muted}66`)));
  }
}
