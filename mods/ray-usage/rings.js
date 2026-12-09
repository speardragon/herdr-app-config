// The sidebar's usage box (view "rings") and a provider's detail popup (view "detail").
// - A ring a limit: outer the 5-hour window, then the week, then a model's own (Fable).
//   A ring shows what is LEFT, green → orange → red as it runs out.
// - A provider with nothing to show (not installed, not signed in, no report) is gray;
//   clicking it opens a terminal tab that installs it or signs in.

import { div, svg, image, PathBuilder } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, run } from "herdr";
import { brand, stamp, ago, when } from "./panel.js";
import { tr } from "./i18n/i18n.js";

export const PROVIDERS = [
  { id: "claude", name: "Claude Code", icon: "icons/claude.svg", bin: "claude",
    install: "curl -fsSL https://claude.ai/install.sh | bash", login: "claude auth login" },
  { id: "codex", name: "Codex", icon: "icons/codex.svg", bin: "codex",
    install: "npm install -g @openai/codex", login: "codex login" },
  { id: "grok", name: "Grok", icon: "icons/grok.svg", tint: true, bin: "grok",
    install: "curl -fsSL https://x.ai/cli/install.sh | bash", login: "grok login" },
  // agy has no login command: its first run signs in.
  { id: "antigravity", name: "Antigravity", icon: "icons/antigravity.svg", bin: "agy",
    install: "curl -fsSL https://antigravity.google/cli/install.sh | bash", login: "agy" },
];

const RING = 40;
const STROKE = 2;
const RING_GAP = 2; // radii land on whole px (19, 15, 11): crisp at 1x
const ICON = 14;
export const RINGS_HEIGHT = RING + 26;

const GREEN = "#98C379";
const ORANGE = "#E5935A";
const RED = "#E06C75";
const left = (r) => (r.used === null ? null : Math.max(0, 100 - r.used));
const tone = (pct) => (pct === null ? null : pct >= 50 ? GREEN : pct >= 20 ? ORANGE : RED);

/** A provider has something to show when it reports at least one limit. */
export const live = (p) => Boolean(p?.rows?.length);

// An arc from 12 o'clock, clockwise, over `frac` of the circle (px in a size×size box).
function arc(size, r, frac) {
  const c = size / 2;
  const f = Math.max(0, Math.min(1, frac));
  const at = (g) => [c + r * Math.sin(2 * Math.PI * g), c - r * Math.cos(2 * Math.PI * g)];
  // Quarter arcs at most — wider ones drift off-center by a px.
  let path = PathBuilder.stroke(STROKE).move_to(c, c - r);
  for (let q = 1; q <= Math.ceil(f * 4 - 1e-9); q++) path = path.arc_to(r, r, 0, false, true, ...at(Math.min(q / 4, f)));
  return path.build();
}

const layer = (size, path, color) => window.paint_path(path, color).absolute().top(0).left(0).size(size);

/** Concentric rings for up to three limits, with `center` in the middle. */
export function rings(t, size, rows, center, dim = false) {
  const shown = rows.slice(0, 3);
  const radii = [0, 1, 2].map((i) => size / 2 - STROKE / 2 - i * (STROKE + RING_GAP));
  const track = dim ? `${t.dim}33` : `${t.foreground}1a`;
  const box = div().relative().size(size).flex_none();
  const tracks = (dim ? [radii[0]] : radii.slice(0, Math.max(1, shown.length))).map((r) => layer(size, arc(size, r, 1), track));
  const fills = dim ? [] : shown.flatMap((row, i) => {
    const pct = left(row);
    return pct === null || pct <= 0 ? [] : [layer(size, arc(size, radii[i], pct / 100), tone(pct))];
  });
  return box.children([...tracks, ...fills])
    .child(h_flex().absolute().top(0).left(0).size(size).items_center().justify_center().child(center));
}

const iconOf = (t, p, size) => (p.tint ? svg(p.icon).size(size).flex_none().text_color(brand(t, p.id)) : image(p.icon).size(size).flex_none());

/** A limit's name: "5-hour limit", "Weekly limit", "Fable limit". */
export function limitName(r) {
  if (r.key === "short") return tr("5-hour limit");
  if (r.key === "week") return tr("Weekly limit");
  if (r.key.startsWith("model-") && r.group) return tr("{model} limit", { model: r.group });
  return [r.group, r.label && tr(r.label)].filter(Boolean).join(" · ");
}

// "2h 13m", "3d 4h", "<1m": how long until `ms`.
export function until(ms) {
  const m = Math.max(0, Math.round((ms - Date.now()) / 60_000));
  if (m < 1) return tr("<1m");
  if (m < 60) return tr("{m}m", { m });
  const h = Math.floor(m / 60);
  if (h < 24) return tr("{h}h {m}m", { h, m: m % 60 });
  return tr("{d}d {h}h", { d: Math.floor(h / 24), h: h % 24 });
}

function tooltipOf(p, found) {
  if (!found) return tr("{name}: not connected. Click to install or sign in.", { name: p.name });
  return [p.name, ...found.rows.map((r) => `${limitName(r)} ${left(r) === null ? "–" : tr("{pct}% left", { pct: left(r) })}`)].join("\n");
}

/** The sidebar box: one ring set a provider. on.detail(id, e) / on.setup(id). */
export function ringsBox(t, providers, on) {
  const byId = new Map(providers.map((p) => [p.id, p]));
  return h_flex().id("usage-rings").size_full().px(8).py(5)
    .child(h_flex().size_full().px(6).items_center().justify_around().rounded(12).border_1().border_color(t.border)
      .children(PROVIDERS.map((p) => {
        const found = byId.get(p.id);
        const ok = live(found);
        return div().id(`ring-${p.id}`).rounded(RING).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .tooltip(tooltipOf(p, ok ? found : null))
          .on_mouse_down("left", (e) => { on.pressed = e.position; })
          .on_click(() => (ok ? on.detail(p.id) : on.setup(p)))
          .child(rings(t, RING, ok ? found.rows : [], div().when(!ok, (el) => el.opacity(0.35)).child(iconOf(t, p, ICON)), !ok));
      })));
}

// ---- Install or sign in -----------------------------------------------------

const quote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Opens a tab that installs the provider (after a y/n) or signs in to it. */
export async function setup(p) {
  const probe = `command -v ${p.bin} >/dev/null || test -x "$HOME/.local/bin/${p.bin}" || test -x "$HOME/.grok/bin/${p.bin}"`;
  const found = await exec("/bin/zsh", ["-lc", probe], { timeout: 10_000 }).then((r) => r.code === 0).catch(() => false);
  const script = found
    ? `${p.login}; exec zsh -il`
    : `echo ${quote(p.install)}; read -q ${quote(`?${tr("Install {name} with this command? (y/n) ", { name: p.name })}`)} && { echo; ${p.install}; }; echo; exec zsh -il`;
  run("tab.new", { name: tr(found ? "{name} sign-in" : "{name} install", { name: p.name }), argv: ["/bin/zsh", "-ilc", script] });
}

// ---- Detail popup -----------------------------------------------------------

export const DETAIL_W = 360;
const PAD = 16;
const HEAD = 48;
const ROW = 84;
const ROW_GAP = 8;
const NOTE = 26;

export const detailHeight = (p) => {
  const n = p?.rows.length ?? 0;
  return PAD * 2 + HEAD + n * ROW + Math.max(0, n - 1) * ROW_GAP + (p?.asOf ? NOTE : 0) + (p?.note ? NOTE : 0);
};

function detailRow(t, r) {
  const pct = left(r);
  const color = tone(pct) ?? t.dim;
  return h_flex().h(ROW).flex_none().px(14).gap(14).items_center().rounded(10).bg(t.hover)
    .child(rings(t, 44, [r], div().text_size(11).font_semibold().text_color(color).child(pct === null ? "–" : `${pct}%`)))
    .child(v_flex().flex_1().min_w(0).gap(4)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(13.5).font_medium().text_color(t.foreground).child(limitName(r)))
        .child(div().text_size(12.5).text_color(color).child(pct === null ? tr("No report") : tr("{pct}% left", { pct }))))
      .child(div().text_size(12).text_color(t.muted).child(r.used === null ? tr("No report since the last reset") : tr("{pct}% used", { pct: r.used })))
      .child(div().text_size(12).text_color(t.dim).truncate()
        .child(r.resets ? tr("Resets {at} · in {left}", { at: when(r.resets), left: until(r.resets) }) : "–")));
}

/** A provider's limits in detail, with a refresh button and when they were read. */
export function detail(t, p, at, loading, refresh) {
  const meta = PROVIDERS.find((x) => x.id === p?.id) ?? {};
  if (!p) return v_flex().id("usage-detail").size_full().p(PAD).bg(t.popover).text_color(t.dim).child(tr("No usage to show yet."));
  return v_flex().id("usage-detail").w(DETAIL_W).h(detailHeight(p)).p(PAD).bg(t.popover).text_color(t.foreground)
    .child(h_flex().h(HEAD).pb(12).gap(8).items_center()
      .child(iconOf(t, { ...meta, ...p, tint: meta.tint ?? p.tint }, 18))
      .child(div().text_size(14.5).font_semibold().child(meta.name ?? p.name))
      .when(Boolean(p.plan), (el) => el.child(div().px(6).h(18).flex().items_center().rounded(9).bg(t.hover).text_size(11.5).text_color(t.muted).child(String(p.plan))))
      .child(div().flex_1())
      .when(Boolean(at), (el) => el.child(div().text_size(11.5).text_color(t.dim).tooltip(tr("When these were read")).child(`${stamp(at)} ${ago(at)}`)))
      .child(div().id("detail-refresh").px(7).h(24).flex().items_center().rounded(6).text_size(13).text_color(t.dim).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(tr("Refresh"))
        .on_click(refresh)
        .child(loading ? "…" : "↻")))
    .child(v_flex().gap(ROW_GAP).children(p.rows.map((r) => detailRow(t, r))))
    .when(Boolean(p.asOf), (el) => el.child(div().h(NOTE).flex().items_end().text_size(12).text_color(t.dim)
      .child(`${tr("as of {at}", { at: when(p.asOf) })} ${ago(p.asOf)}`)))
    .when(Boolean(p.note), (el) => el.child(div().h(NOTE).flex().items_center().truncate().text_size(12).text_color(t.dim).child(tr(p.note))));
}
