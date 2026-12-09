import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, theme, run, window, keys, openOverlay, props, focused, shared, layout } from "herdr";
import { LOCALES, locale, tr } from "./i18n/i18n.js";

// Status-bar blocks of other mods that ray-toggles can hide: narrowed to 1px (the mod
// stays loaded: its key, its watching), its divider hidden. px: the width to give back.
const BLOCKS = [
  { key: "bar:sys", id: "ray-sys", px: 212, divider: "div-ray-sys" },
  { key: "bar:sync", id: "ray-sync", px: 104, divider: "div-ray-sync" },
  { key: "bar:xmas", id: "xmas", px: 34, divider: "div-xmas" },
];

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const hit = find(child, id);
    if (hit) return hit;
  }
  return null;
}

// Only on a mismatch, so a width someone set by hand stays.
function fitBlocks(off) {
  const root = layout();
  for (const b of BLOCKS) {
    const node = find(root, b.id), divider = find(root, b.divider), hide = off.has(b.key);
    if (node && hide !== ((node.size?.px ?? 0) <= 1)) run("layout.resize", { id: b.id, px: hide ? 1 : b.px });
    if (divider && hide !== Boolean(divider.hidden)) run(hide ? "layout.hide" : "layout.show", { id: b.divider });
  }
}

export default class WorkspaceStatus extends View {
  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? tr("{key}  commands", { key }) : tr("commands");
  }

  render() {
    const t = theme();
    const space = spaces().find(s => s.active);
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    // A layout leaves the machine and the agent count out with props { machine: false, agents: false }.
    const show = (name) => props()?.[name] !== false;
    const off = new Set(shared("ray.menus.hidden") ?? []);
    fitBlocks(off);
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(13.5).text_color(t.muted)
      .when(show("machine"), el => el.child(label(space?.machine ? "server" : "monitor", space?.machine ?? tr("This computer"))))
      .when(Boolean(space?.branch) && !off.has("bar:branch"), el => el.child(label("branch", space.branch)))
      .when(show("agents"), el => el.child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(tr("{n} agents", { n: list.length }))
        .when(needs > 0, el => el.child(div().text_color(t.blocked).child(tr("· {n} needs you", { n: needs }))))))
      .when(!off.has("bar:locale"), (bar) => bar.child(h_flex().id("locale").gap(6).items_center().cursor_pointer().hover(s => s.text_color(t.foreground))
        .tooltip(tr("Language"))
        .on_click(() => openOverlay({ mod: "ray-locale", kind: "popup", width: 180, height: 78 + 31 * LOCALES.length }))
        .child(svg("mods/ray-locale/globe.svg").size(13)).child(locale().name)))
      // Prompt buttons (ray-prompts): the pane is taken at mouse down, before the popup takes focus.
      .when(!off.has("bar:prompts"), (bar) => bar.child(h_flex().id("prompts").gap(6).items_center().cursor_pointer().hover(s => s.text_color(t.foreground))
        .tooltip(tr("Prompts"))
        .on_mouse_down("left", () => { this.pane = focused()?.pane ?? null; })
        .on_click(() => openOverlay({ mod: "ray-prompts", kind: "popup", width: 400, height: 460, props: { pane: this.pane } }))
        .child(svg("mods/ray-prompts/icons/sparkles.svg").size(13)).child(tr("Prompts"))))
      // Keyboard keys (ray-keys) for the terminal focused at mouse down.
      .when(!off.has("bar:keys"), (bar) => bar.child(h_flex().id("keys").gap(6).items_center().cursor_pointer().hover(s => s.text_color(t.foreground))
        .tooltip(tr("Keyboard"))
        .on_mouse_down("left", () => { this.terminal = focused()?.terminal ?? null; })
        .on_click(() => openOverlay({ mod: "ray-keys", kind: "popup", width: 400, height: 140, props: { terminal: this.terminal } }))
        .child(svg("mods/ray-keys/icons/keyboard.svg").size(13)).child(tr("Keyboard"))))
      // What shows in the tab bar and here (ray-toggles); this one always shows.
      .child(h_flex().id("toggles").items_center().cursor_pointer().hover(s => s.text_color(t.foreground))
        .tooltip(tr("Show or hide bar items"))
        .on_click(() => openOverlay({ mod: "ray-toggles", kind: "popup", width: 460, height: 400 }))
        .child(svg("mods/ray-toggles/sliders.svg").size(13)))
      .child(div().flex_1())
      // The commands shortcut hint; a layout leaves it out with props { palette: false }.
      .when(props()?.palette !== false, el => el.child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint(t))));
  }
}
