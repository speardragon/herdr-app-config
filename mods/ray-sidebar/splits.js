// How each tab's panes are split, drawn as a tiny map on a pane's row
// (minimap): the tab's shape, with that row's pane filled in.
// The split tree isn't in the mod API: read from herdr-core's saved doc,
// this computer's as a file, another machine's by `hc exec` there.

import { div } from "gpui-kit";
import { home, readTextFile, hc } from "herdr";
import { tr } from "./i18n/i18n.js";

const DOC = ".local/state/herdr-core/default/docs.json";
const POLL_MS = 3000; // a divider dragged changes weights, nothing else tells
const REMOTE_MS = 8000;
const W = 20;
const H = 14;
const GAP = 1;

// A machine's doc names its terminals bare; the app prefixes them.
const at = (m, terminal) => (m && terminal ? `${m}/${terminal}` : terminal);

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
    this.at = new Map(); // machine ("" this computer) -> { t, key, busy, trees }
  }

  // Called often (the sidebar's tick): per machine, reads when its panes came
  // or went, else every POLL_MS (REMOTE_MS for another machine: an exec over its link).
  check(now, panes, cx) {
    const keys = new Map();
    for (const p of panes) {
      const m = p.pane.includes("/") ? p.pane.split("/")[0] : "";
      keys.set(m, `${keys.get(m) ?? ""}${p.pane}:${p.tab},`);
    }
    for (const m of this.at.keys()) if (!keys.has(m)) { this.at.delete(m); this.merge(cx); }
    for (const [m, key] of keys) {
      const st = this.at.get(m) ?? this.at.set(m, { t: 0, key: "", busy: false, trees: new Map() }).get(m);
      if (st.busy || (key === st.key && now - st.t < (m ? REMOTE_MS : POLL_MS))) continue;
      Object.assign(st, { busy: true, key, t: now });
      cx.spawn(async (cx) => {
        try {
          const text = m ? (await hc(["exec", "--on", m, `cat ~/${DOC}`])).stdout : await readTextFile(`${home()}/${DOC}`);
          const next = new Map();
          for (const space of JSON.parse(text || "{}")["herdr-app"]?.value?.spaces ?? []) {
            for (const tab of space.tabs ?? []) {
              const all = leaves(tab.root ?? {});
              if (all.length > 1) for (const leaf of all) if (leaf.content?.terminal) next.set(at(m, leaf.content.terminal), { root: tab.root, m });
            }
          }
          st.trees = next;
          this.merge(cx);
        } catch {
          // mid-write, the machine away or a format this doesn't know: keep what was read last
        } finally {
          st.busy = false;
        }
      });
    }
  }

  merge(cx) {
    const next = new Map([...this.at.values()].flatMap((st) => [...st.trees]));
    const sig = (map) => JSON.stringify([...map]);
    const same = sig(next) === sig(this.byTerminal);
    this.byTerminal = next;
    if (!same) cx.notify();
  }

  // The map for a terminal's row, or null when its tab has one pane.
  // A click takes the pane out of the split (`out`).
  map(t, terminal, out) {
    const tree = this.byTerminal.get(terminal);
    if (!tree) return null;
    return div().id(`split-map-${terminal}`).relative().w(W).h(H).flex_none().cursor_pointer()
      .hover((s) => s.opacity(0.7))
      .tooltip(tr("Split out: give this pane a tab of its own"))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); out(terminal, cx); })
      .children(cells(tree.root, 0, 0, W, H).map((c) => div().absolute().left(c.x).top(c.y).w(c.w).h(c.h).rounded(1.5)
        .bg(at(tree.m, c.terminal) === terminal ? t.accent : `${t.muted}66`)));
  }
}
