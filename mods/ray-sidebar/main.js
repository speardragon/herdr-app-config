// The ray-theme sidebar: spaces with their agents under them, one machine at a
// time. From the top: a tab per machine (once one isn't this computer), a
// "Spaces" line with search and the agents' sort, then each space (avatar,
// name, what's unusual about its git, a chevron that folds its agents) with its
// agents hanging under it, and "New space" at the end.
// A space: click to switch, right-click for its menu, drag to reorder.
// An agent: click to focus it; on hover, the pin marks it with a color (agent-color.js).
// The same mod draws its own overlays, by props: { sortMenu } the sort popup,
// { colorMenu: address } an agent's color palette,
// { spaceMenu: id } a space's right-click menu, { logo: id } its logo editor.
// Built from the stock spaces and agents mods (git.js, machines.js, agents.js).

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, panes, agents, terminals, focused, run, openOverlay, closeOverlay, theme, shared, setShared, setAgentOrder, props, window, layout } from "herdr";
import { Git, where } from "./git.js";
import { Machines } from "./machines.js";
import { AgentTimes, SORTS, RANK, names, givenName, tree, kidStatus, statusMark } from "./agents.js";
import { agentRow, subRow, ccRow, termRow, tabBox, subBox, busy, ROW_H } from "./agent-rows.js";
import { CcSubs, withCc } from "./cc-subs.js";
import { CcPopup } from "./cc-popup.js";
import { colorMenu } from "./agent-color.js";
import { SpaceMenu } from "./space-menu.js";
import { LogoEditor } from "./logo-editor.js";
import { Splits } from "./splits.js";
import { avatar } from "./logo.js";
import { tr } from "./i18n/i18n.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Back from the rail to the width it had.
function unfoldSidebar() {
  setShared("sidebar.collapsed", false);
  run("layout.resize", { id: "sidebar", px: shared("sidebar.width") ?? 268 });
}

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];

// A space's color, as a fill for its letter.
function fillOf(t, id) {
  const color = (shared("space.colors") ?? {})[id] ?? "ansi6";
  return color.startsWith("#") ? color : (MARK[color] ?? t[color]);
}

const AVATAR_X = 17; // the middle of a space's avatar, where its agents' line runs
const NESTED_X = 36; // the same for a worktree space, drawn indented

const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const load = (key, fallback) => JSON.parse(localStorage.getItem(key) ?? fallback);

const DRAG_PX = 5; // a press moved less is a click
const DRAG_MS = 20000; // a press held longer was let go where the list didn't hear

// Each row with the block it is in: a space and the worktree spaces under it move as one.
function blocks(rows) {
  let id = null;
  return rows.map((r, n) => {
    if (!r.tree) id = r.w.id;
    return { ...r, block: { id: id ?? r.w.id, first: !r.tree, last: !rows[n + 1]?.tree } };
  });
}

export default class Sidebar extends View {
  init(_props, cx) {
    const p = props();
    if (p?.sortMenu || p?.colorMenu) return;
    if (p?.spaceMenu) { this.menu = new SpaceMenu(p.spaceMenu, cx); return; }
    if (p?.logo) { this.editor = new LogoEditor(p.logo, cx); return; }
    if (p?.ccSub) { this.ccPopup = new CcPopup(p.ccSub, cx); return; }
    this.git = new Git();
    this.machines = new Machines();
    this.times = new AgentTimes();
    this.cc = new CcSubs();
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    // The press that may become a drag: { kind: "space", id, fixed } or
    // { kind: "tab", space, tab }, with at (where pressed), t (when), over
    // (the space or tab under the pointer) and moved (it left its spot).
    this.drag = null;
    this.paneDrag = null; // a pane's row pressed: { terminal, pane, at, t, into: the pane it would split, seen }
    this.hovered = null;
    this.foldedSpaces = new Set(load("spaces.folded", "[]"));
    this.foldedAgents = new Set();
    this.tab = load("machine.tab", "null"); // the machine shown; null: this computer
    this.activeOn = undefined; // the active space's machine at the last look
    this.lastOn = new Map(); // machine -> the space last active on it
    this.splits = new Splits();
    this.machines.refresh(cx);
    cx.timer.every(15000, (cx) => this.machines.refresh(cx));
    cx.timer.every(250, (cx) => this.checkNew(cx));
    cx.timer.every(30000, (cx) => cx.notify()); // the agents' "5m" grow
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    this.splits.check(now, panes(), cx);
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.git.due(now, sp, panes(), (m) => m === this.tab);
    if (due.size) this.git.refresh(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
    this.cc.tick(cx);
  }

  showMachine(name) {
    this.tab = name;
    localStorage.setItem("machine.tab", JSON.stringify(name));
  }

  toggleSpace(id) {
    this.foldedSpaces.has(id) ? this.foldedSpaces.delete(id) : this.foldedSpaces.add(id);
    localStorage.setItem("spaces.folded", JSON.stringify([...this.foldedSpaces]));
  }

  toggleAgent(address) {
    this.foldedAgents.has(address) ? this.foldedAgents.delete(address) : this.foldedAgents.add(address);
  }

  // Every space gets a color the fewest others have; colors of gone spaces go.
  assignColors(sp) {
    const before = shared("space.colors") ?? {};
    const ids = new Set(sp.map((p) => p.id));
    const kept = Object.fromEntries(Object.entries(before).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(before).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = (c) => Object.values(kept).filter((v) => v === c).length;
      kept[p.id] = PALETTE.reduce((best, c) => (uses(c) < uses(best) ? c : best));
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const info = this.git.info;
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in info || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: info[where(w, ps)] ?? null })).filter((r) => this.shown.has(r.w.id));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: false });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      out.push(...list.filter((k) => nested(k) && k.g.repo === r.g.repo).map((k) => ({ ...k, tree: true })));
    }
    return out;
  }

  // The agents, in the order shown: by space, then by the sort.
  // -> { bySpace: Map space id -> agents, listed: Map address -> status, all: terminals() }
  agentsBySpace(sp) {
    const every = terminals();
    const all = every;
    // A kept sub-agent (one given a pane) stays under its parent, where it was
    // before the keep: it has no row of its own among the space's agents and terminals.
    const paneOf = new Map(panes().filter((p) => p.terminal).map((p) => [p.terminal, p]));
    const under = new Set(agents().flatMap((a) => tree(every, a.address).map((s) => s.t.address)));
    const kept = new Map([...paneOf].filter(([addr]) => under.has(addr)));
    // The other panes of a kept sub-agent's tab (splits made there) go with it:
    // listed right after it, at its level.
    const mates = new Map();
    const claimed = new Set();
    for (const [addr, pane] of [...kept]) {
      if (claimed.has(pane.tab)) continue;
      claimed.add(pane.tab);
      const rest = [...paneOf].filter(([other, p]) => p.tab === pane.tab && !under.has(other)).map(([other]) => other);
      if (!rest.length) continue;
      mates.set(addr, every.filter((k) => rest.includes(k.address)));
      for (const other of rest) kept.set(other, paneOf.get(other));
    }
    const mate = new Set([...mates.values()].flat().map((k) => k.address));
    const list = agents().filter((a) => !kept.has(a.address));
    const listed = new Map(agents().map((a) => [a.address, a.status]));
    const now = Date.now();
    this.times.track(list, now);
    this.times.hold(list);
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.times.rank(a), ...tree(all, a.address, [], mates).map((s) => RANK[kidStatus(s.t, listed)] ?? 0))]));
    const byPriority = sortOf().id === "priority";
    const order = (x, y) => (byPriority ? urgency.get(y.address) - urgency.get(x.address) || this.times.since(y) - this.times.since(x) || y.seq - x.seq : 0);
    // Agents of one tab stay together, where the first of them sorts.
    const together = (arr) => [...new Set(arr.map((a) => a.tab))].flatMap((tab) => arr.filter((a) => a.tab === tab));
    // Tab order: as the tab bar has them (a row dragged here moves its tab there).
    const tabAt = new Map(sp.flatMap((s) => (s.tabs ?? []).map((x, n) => [x.id, n])));
    const inOrder = (arr) => (byPriority ? arr.sort(order) : arr.sort((x, y) => (tabAt.get(x.tab) ?? 0) - (tabAt.get(y.tab) ?? 0)));
    const bySpace = new Map(sp.map((s) => [s.id, together(inOrder(list.filter((a) => a.space === s.id)))]));
    const placed = new Set([...bySpace.values()].flat().map((a) => a.address));
    setAgentOrder([...[...bySpace.values()].flat(), ...list.filter((a) => !placed.has(a.address))].map((a) => a.address));
    // The terminals that run no agent, by space, in pane order.
    const taken = new Set(list.map((a) => a.pane));
    const ps = panes().filter((p) => p.terminal && !p.program?.agent && !taken.has(p.pane) && !kept.has(p.terminal));
    const terms = new Map(sp.map((s) => {
      const tabs = new Set((s.tabs ?? []).map((x) => x.id));
      return [s.id, ps.filter((p) => tabs.has(p.tab))];
    }));
    // Working, but only at what it left running: the reply is over and a
    // background shell goes on ("1 shell still running", the agent's own word).
    const bg = new Set(every.filter((k) => /^\d+ shells? still running$/.test(k.report?.msg ?? "")).map((k) => k.address));
    // Tab id -> the name someone gave it: a kept sub-agent's row shows it.
    const tabNames = new Map(sp.flatMap((s) => s.tabs ?? []).filter((x) => x.named).map((x) => [x.id, x.name]));
    return { bySpace, terms, bg, kept, mates, mate, listed, all, now, tabNames, labels: names(list, sp.flatMap((s) => s.tabs ?? [])) };
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex().w_full().p(5).bg(t.popover).text_size(14.5)
      .child(div().px(8).pt(4).pb(6).text_size(12.5).text_color(t.dim).child(tr("Sort agents")))
      .children(SORTS.map((s) => h_flex().id(`sort-${s.id}`).h(31).px(8).gap(9).rounded(7).items_center().text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(tr(s.label)))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  // One tab per machine; the one not shown says when an agent there needs you.
  // The window follows the machine's toggle: to the space last shown on that
  // machine (since the app started), else its first. None there: only the list changes.
  goToMachine(m) {
    const on = spaces().filter((s) => (s.machine ?? null) === m);
    if (!on.length || on.some((s) => s.active)) return;
    run("space.select", { id: (on.find((s) => s.id === this.lastOn.get(m)) ?? on[0]).id });
  }

  machineTabs(t, machineNames) {
    const waiting = new Set(agents().filter((a) => a.status === "blocked").map((a) => (a.address.includes("/") ? a.address.split("/")[0] : null)));
    return h_flex().flex_none().mx(12).mt(4).mb(6).p(2).h(34).rounded(17).border_1().border_color(t.border)
      .children(machineNames.map((m) => {
        const on = m === this.tab;
        const connected = !m || this.machines.get(m)?.state === "connected";
        const mark = m === null ? "mods/workspace-chrome/monitor.svg" : m === "home" ? "mods/ray-sidebar/home.svg" : "mods/workspace-chrome/server.svg";
        return h_flex().id(`machine-tab-${m ?? "local"}`).flex_1().min_w(0).h_full().px(8).gap(7).rounded(15).items_center().justify_center()
          .text_size(13.5).cursor_pointer()
          .when(on, (el) => el.bg(t.raised).text_color(t.foreground))
          .when(!on, (el) => el.text_color(connected ? t.muted : t.dim).hover((s) => s.text_color(t.foreground)))
          .on_click((_e, cx) => { this.showMachine(m); this.goToMachine(m); cx.notify(); })
          .child(svg(mark).size(14).flex_none())
          .child(div().min_w(0).truncate().child(m ?? tr("This computer")))
          .when(!on && waiting.has(m), (el) => el.child(div().size(6).rounded(3).flex_none().bg(t.blocked)));
      }));
  }

  // What's wrong with a machine that isn't connected, and a way back to one
  // that was rebuilt; null when all is well.
  machineState(t, m) {
    const repair = this.machines.reconnecting[m];
    const machine = this.machines.get(m);
    const rebuilt = this.machines.rebuilt(machine) || Boolean(repair);
    if (!m || (machine?.state === "connected" && !rebuilt)) return null;
    return h_flex().id(`machine-state-${m}`).h(28).flex_none().px(8).gap(6).items_center().text_size(13).text_color(t.dim)
      .child(div().size(6).rounded(3).flex_none().bg(t.dim))
      .when(!rebuilt, (el) => el.child(div().flex_1().truncate().child(tr((machine?.state ?? "asleep").replace(/_/g, " ")))))
      .when(rebuilt, (el) => el
        .child(div().flex_1().min_w(0).truncate().child(repair?.error || tr("rebuilt ·")))
        .child(div().id(`machine-connect-${m}`).flex_none().cursor_pointer().text_color(repair?.error ? t.blocked : t.muted)
          .hover((s) => s.text_color(t.foreground))
          .tooltip(repair?.error || tr("This machine was rebuilt or replaced. Click to connect to the new one."))
          .on_click((_e, cx) => this.machines.reconnect(machine, cx))
          .child(tr(repair?.busy ? "Connecting…" : "Connect"))));
  }

  // Only what's unusual, after the name: "herdr · spike ↑2 ↓1". The repo or
  // branch goes when the name already says it (a worktree is named after its
  // branch), and master/main go: nearly every space is on one.
  gitTail(g, nested, name, t) {
    const raw = g.branch ?? "detached";
    const same = (a) => a.toLowerCase() === name.toLowerCase();
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = nested || same(g.name) ? "" : g.name;
    const text = [repo, branch].filter(Boolean).join(" · ");
    return h_flex().flex_1().min_w(0).gap(5).justify_end().items_center().text_size(13).text_color(t.dim)
      .when(Boolean(text), (el) => el.child(div().min_w(0).truncate().child(text)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`↑${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`↓${g.behind}`)));
  }

  // The chevron that folds a space's agents; folded, it says how many there
  // are and the most urgent state among them.
  spaceFold(t, w, mine, terms) {
    const open = !this.foldedSpaces.has(w.id);
    // A terminal busy at a command counts as working.
    const top = [...mine.map((a) => a.status), ...(terms.some((p) => busy(p.program)) ? ["working"] : [])]
      .reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
    return h_flex().id(`space-fold-${w.id}`).flex_none().h(22).px(3).gap(4).items_center().rounded(5).text_size(12.5).text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => { this.drag = null; cx.stop_propagation(); })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.toggleSpace(w.id);
        cx.notify();
      })
      .when(!open, (el) => el
        .when(Boolean(top) && top !== "idle", (x) => x.child(statusMark(t, top, true)))
        .child(String(mine.length + terms.length)))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).flex_none());
  }

  // The tab bar's "+" menu, for this space: it opens on the active space, so go there first.
  spaceNew(t, w) {
    return div().id(`space-new-${w.id}`).flex_none().size(22).flex().items_center().justify_center().rounded(5)
      .text_size(15).text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tr("New tab"))
      .on_mouse_down("left", (_e, cx) => { this.drag = null; cx.stop_propagation(); })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (!w.active) run("space.select", { id: w.id });
        openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 });
      })
      .child("+");
  }

  // A press on a space's line or a tab's rows. Ids, not places in the list:
  // the list can change under a held press.
  press(drag, e) {
    this.drag = { ...drag, at: e.position, t: Date.now(), over: drag.id ?? drag.tab, moved: false };
    this.fresh = true;
  }

  // The press still held, or null. One let go where the list can't hear it
  // (outside the sidebar) is forgotten rather than finished by a later click.
  held(kind) {
    const d = this.drag;
    if (d && Date.now() - d.t > DRAG_MS) this.drag = null;
    return this.drag?.kind === kind ? this.drag : null;
  }

  // The pointer over `over` while pressed. Only a real move (DRAG_PX) starts a
  // drag: a click that slips onto the next row isn't one.
  dragOver(d, over, e, cx) {
    if (!d.moved && Math.hypot(e.position.x - d.at.x, e.position.y - d.at.y) < DRAG_PX) return;
    if (d.moved && d.over === over) return;
    d.moved = true;
    d.over = over;
    cx.notify();
  }

  // A pane's row pressed: it may be dragged onto another pane's row (paneOver).
  pressPane(terminal, pane, e) {
    this.paneDrag = { terminal, pane, at: e.position, t: Date.now(), into: null, seen: null };
  }

  heldPane() {
    const p = this.paneDrag;
    if (p && Date.now() - p.t > DRAG_MS) this.paneDrag = null;
    return this.paneDrag;
  }

  // The pointer on another pane's row while one is dragged. The middle of the
  // row takes it as a split; its top and bottom edges stay the tab's reorder.
  paneOver(pane, e, cx) {
    const p = this.heldPane();
    if (!p || p.pane === pane || !e.bounds) return;
    if (Math.hypot(e.position.x - p.at.x, e.position.y - p.at.y) < DRAG_PX) return;
    const y = e.local_position.y / e.bounds.height;
    const into = y > 0.25 && y < 0.75 ? pane : null;
    p.seen = e.position;
    if (p.into !== into) { p.into = into; cx.notify(); }
  }

  // Any move in the list: off the row that would take the drop, it no longer does.
  // - same event reaches the row too (paneOver), in either order: `seen` tells
  paneAway(e, cx) {
    const p = this.heldPane();
    if (!p?.into || (p.seen && p.seen.x === e.position.x && p.seen.y === e.position.y)) return;
    p.into = null;
    cx.notify();
  }

  // Moves a pane beside another, in that one's tab (target null: to a tab of
  // its own). No command moves a pane: it is parked (the terminal runs on) and
  // kept again, right of the target or as a tab.
  // Names go with the panes: a name given to a pane dies with the pane, and a
  // tab's name stops being its pane's once the tab is shared. So what each of
  // the two was called is written onto its pane first (target) and again
  // after the move (the moved one's new pane; alone, its new tab too).
  splitInto(terminal, target, cx) {
    const tabs = spaces().flatMap((s) => s.tabs ?? []);
    const name = givenName(panes().find((x) => x.terminal === terminal), tabs);
    const there = panes().find((x) => x.pane === target);
    const stays = there && !there.name ? givenName(there, tabs) : null;
    run("terminal.park", { terminal });
    cx.spawn(async (cx) => {
      for (let n = 0; n < 40 && panes().some((x) => x.terminal === terminal); n++) await cx.sleep(50);
      if (panes().some((x) => x.terminal === terminal)) return;
      // Target gone meanwhile: a tab of its own rather than left without a pane.
      const alone = !target || !panes().some((x) => x.pane === target);
      if (!alone) {
        if (stays) run("pane.rename", { pane: target, name: stays });
        run("pane.focus", { pane: target });
      }
      run("terminal.keep", { terminal, place: alone ? "tab" : "right" });
      if (!name) return;
      let now = null;
      for (let n = 0; n < 40 && !(now = panes().find((x) => x.terminal === terminal)); n++) await cx.sleep(50);
      if (!now) return;
      run("pane.rename", { pane: now.pane, name });
      if (alone) run("tab.rename", { id: now.tab, name });
    });
  }

  release(ag, cx) {
    const p = this.heldPane();
    this.paneDrag = null;
    if (p?.into) {
      this.drag = null;
      cx.notify();
      this.splitInto(p.terminal, p.into, cx);
      return;
    }
    const d = this.held("space") ?? this.held("tab");
    this.drag = null;
    if (!d) return;
    cx.notify();
    const all = spaces();
    // A tab's rows dropped on another tab's (tabGroup): the tab goes there in the tab bar.
    if (d.kind === "tab") {
      const index = (all.find((s) => s.id === d.space)?.tabs ?? []).findIndex((x) => x.id === d.over);
      if (d.moved && d.over !== d.tab && index >= 0) run("tab.move", { id: d.tab, index: index + 1 });
      return;
    }
    const source = all.find((s) => s.id === d.id);
    if (!source) return;
    // Once dragged it is never a click: let go on its own spot, nothing happens.
    if (d.moved) {
      const index = d.over === d.id ? -1 : all.findIndex((s) => s.id === d.over);
      if (index >= 0) run("space.move", { id: source.id, index: index + 1 });
    }
    // A click goes to the space; only its chevron (spaceFold) folds it.
    else run("space.select", { id: source.id });
  }

  // A space's own line. Pressing it starts a drag (see spaceGroup, which takes
  // the drop); right-click opens its menu.
  spaceRow({ w, g, tree: nested }, t, mine, terms) {
    const on = w.active;
    return v_flex().id(`space-${w.id}`).px(8).h(nested ? 28 : 32).flex_none().justify_center().rounded(8)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      // A worktree's line stays under its repo: pressed for the click, never dragged.
      .on_mouse_down("left", (e) => this.press({ kind: "space", id: w.id, fixed: nested }, e))
      // A popup is as tall as its items; height is only the most.
      .on_mouse_down("right", () => openOverlay({ mod: "ray-sidebar", kind: "popup", width: 200, height: 300, props: { spaceMenu: w.id } }))
      .child(h_flex().gap(9).items_center()
        .when(nested, (el) => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
        .when(!nested, (el) => el.child(avatar(w, 18, fillOf(t, w.id))))
        .child(div().flex_shrink(0).max_w(140).truncate().text_color(t.foreground).child(w.name))
        .child(g ? this.gitTail(g, nested, w.name, t) : div().flex_1())
        .child(this.spaceNew(t, w))
        .when(mine.length + terms.length > 0, (el) => el.child(this.spaceFold(t, w, mine, terms))));
  }

  // The rows under a space: its agents and their sub-agents, unless folded.
  agentRows(r, t, ag, mine, terms, shown) {
    if (!(mine.length + terms.length) || this.foldedSpaces.has(r.w.id)) return [];
    const x = r.tree ? NESTED_X : AVATAR_X;
    // By tab: agents first (they come together), then the tab's terminals.
    const groups = [];
    const of = (tab) => groups.find((g) => g.tab === tab) ?? groups[groups.push({ tab, agents: [], terms: [] }) - 1];
    for (const a of mine) of(a.tab).agents.push(a);
    for (const p of terms) of(p.tab).terms.push(p);
    const byTab = sortOf().id !== "priority";
    const tabAt = (tab) => (r.w.tabs ?? []).findIndex((c) => c.id === tab);
    if (byTab) groups.sort((a, b) => tabAt(a.tab) - tabAt(b.tab));
    return groups.flatMap((g, n) => {
      const last = n === groups.length - 1;
      const boxed = g.agents.length + g.terms.length > 1;
      const rows = [];
      g.agents.forEach((a, k) => {
        const end = last && k === g.agents.length - 1 && !g.terms.length;
        const subs = withCc(tree(ag.all, a.address, [], ag.mates), this.cc.of(a.address), (addr) => this.cc.of(addr), a.address);
        rows.push({ h: ROW_H.agent, el: agentRow(this, t, a, { x, boxed, last: end, bg: ag.bg.has(a.address), name: ag.labels.get(a.address), subs, listed: ag.listed, since: this.times.since(a), now: ag.now, map: this.splits.map(t, a.address, (term, cx) => this.splitInto(term, null, cx)) }) });
        if (this.foldedAgents.has(a.address)) return;
        const sub = (s, inBox) => (s.cc ? { h: ROW_H.sub, el: ccRow(this, t, s, { x, boxed: inBox, through: !end, pane: a.pane, program: a.program }) } : { h: ROW_H.sub, el: subRow(this, t, s, { x, boxed: inBox, through: !end, listed: ag.listed, shown, bg: ag.bg.has(s.t.address), pane: ag.kept.get(s.t.address), map: this.splits.map(t, s.t.address, (term, cx) => this.splitInto(term, null, cx)), mate: ag.mate.has(s.t.address), tabName: ag.mate.has(s.t.address) || ag.mates.has(s.t.address) ? null : ag.tabNames.get(ag.kept.get(s.t.address)?.tab) }) });
        // A kept sub-agent whose tab was split: it, what hangs under it and its tab's other panes, in one box.
        for (let i = 0; i < subs.length; i++) {
          const others = subs[i].cc ? null : ag.mates.get(subs[i].t.address);
          const to = others ? subs.findLastIndex((s) => !s.cc && others.some((k) => k.address === s.t.address)) : -1;
          if (to <= i) { rows.push(sub(subs[i], boxed)); continue; }
          rows.push({ h: (to - i + 1) * ROW_H.sub + 6, el: subBox(t, x, subs[i].t.address, subs.slice(i, to + 1).map((s) => sub(s, true)), { through: !end, boxed }) });
          i = to;
        }
      });
      // A tab someone named shows that name, like an agent's row; not in a box (its rows would all repeat it).
      const tab = (r.w.tabs ?? []).find((c) => c.id === g.tab);
      const tabName = !boxed && tab?.named ? tab.name : null;
      g.terms.forEach((p, k) => rows.push({ h: ROW_H.term, el: termRow(this, t, p, { x, boxed, last: last && k === g.terms.length - 1, tabName, map: this.splits.map(t, p.terminal, (term, cx) => this.splitInto(term, null, cx)) }) }));
      const els = boxed ? [tabBox(t, x, `${r.w.id}-${g.tab}`, rows, last)] : rows.map((row) => row.el);
      // Sorted by state, the order isn't one to rearrange.
      return byTab ? [this.tabGroup(t, r.w, g.tab, tabAt, els)] : els;
    });
  }

  // One tab's rows, as the thing dragged: pressed and let go over another
  // tab's rows of the same space, its tab moves there (release()). The dragged
  // rows are dimmed; a line shows the side it lands on.
  tabGroup(t, w, tab, tabAt, els) {
    const d = this.held("tab");
    const moving = Boolean(d) && d.moved && d.space === w.id && Boolean(d.over) && d.over !== d.tab && !this.paneDrag?.into;
    return v_flex().relative().id(`tab-group-${w.id}-${tab}`).flex_none()
      .when(moving && d.tab === tab, (el) => el.opacity(0.45))
      .when(moving && d.over === tab, (el) => el.child(
        div().absolute().left(24).right(0).h(2).rounded(1).bg(t.accent)
          .when(tabAt(d.tab) < tabAt(tab), (line) => line.bottom(-1))
          .when(tabAt(d.tab) > tabAt(tab), (line) => line.top(-1)),
      ))
      .on_mouse_down("left", (e) => this.press({ kind: "tab", space: w.id, tab }, e))
      .on_mouse_move((e, cx) => {
        const drag = this.held("tab");
        if (drag) this.dragOver(drag, drag.space === w.id ? tab : null, e, cx);
      })
      .children(els);
  }

  // A space with its agents, as one block: a space dragged by its line is
  // dropped anywhere on another space's block (its agents' rows too) and goes
  // there with its agents (the drop itself: release()). While dragged the whole block is dimmed, and a line
  // on the block under the pointer shows which side it will land on.
  // r.block: { id: the space whose block this row is in (a worktree's: its
  // repo's), first, last: this row opens / ends that block }.
  spaceGroup(r, t, ag, first, shown) {
    const { w, block } = r;
    const mine = ag.bySpace.get(w.id) ?? [];
    const terms = ag.terms.get(w.id) ?? [];
    const d = this.held("space");
    const dragging = Boolean(d) && d.moved && Boolean(d.over) && d.over !== d.id;
    const at = (id) => spaces().findIndex((s) => s.id === id);
    const down = dragging && at(d.id) < at(d.over);
    return v_flex().relative().id(`group-${w.id}`).flex_none()
      .when(!first && !r.tree, (el) => el.mt(8))
      .when(dragging && block.id === d.id, (el) => el.opacity(0.45))
      // Below the whole block going down, above it going up: where it will land.
      .when(dragging && block.id === d.over && (down ? block.last : block.first), (el) => el.child(
        div().absolute().left(0).right(0).h(2).rounded(1).bg(t.accent)
          .when(down, (line) => line.bottom(-3))
          // The list clips what is above its first row: there the line goes inside.
          .when(!down, (line) => line.top(first ? 0 : -3)),
      ))
      .on_mouse_move((e, cx) => {
        const drag = this.held("space");
        if (!drag || drag.fixed) return;
        const source = spaces().find((s) => s.id === drag.id);
        this.dragOver(drag, source && (source.machine ?? null) === (w.machine ?? null) ? block.id : null, e, cx);
      })
      .child(this.spaceRow(r, t, mine, terms))
      .children(this.agentRows(r, t, ag, mine, terms, shown));
  }

  // The rail: a number per space and per agent, each with its state.
  rail(t, rows, ag) {
    const line = (id, n, on, mark, go) => h_flex().id(id).h(26).flex_none().px(6).gap(4).items_center().justify_center()
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(go)
      .child(div().text_color(on ? t.foreground : t.muted).child(String(n)))
      .child(h_flex().w(14).flex_none().items_center().justify_center().child(mark));
    const dot = (status) => div().text_color(t[status] ?? t.unknown).child(status === "blocked" || status === "done" ? "●" : "·");
    const mine = rows.flatMap((r) => ag.bySpace.get(r.w.id) ?? []);
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(15)
      .child(v_flex().id("rail").flex_1().min_h(0).overflow_y_scrollbar()
        .children(rows.map((r) => line(`space-${r.w.id}`, r.i + 1, r.w.active, dot(r.w.status), () => run("space.select", { id: r.w.id }))))
        .child(div().h(1).flex_none().my(6).bg(t.border))
        .children(mine.map((a, n) => line(`ag-${a.address}`, n + 1, a.focused, statusMark(t, a.status, true, ag.bg.has(a.address)), () => run("pane.focus", { pane: a.pane })))))
      .child(h_flex().h(28).flex_none().items_center().justify_center()
        .child(div().id("unfold").text_size(15).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(unfoldSidebar).child("»")));
  }

  headButton(t, id, mark, tip, go) {
    return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .on_click(go)
      .child(svg(mark).size(15));
  }

  render() {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    if (props()?.colorMenu) return colorMenu(t, props().colorMenu);
    if (this.menu) return this.menu.render(t);
    if (this.ccPopup) return this.ccPopup.render(t);
    if (this.editor) return this.editor.render(t, fillOf(t, this.editor.id));
    const sp = spaces();
    this.assignColors(sp);
    const machineNames = this.machines.names(sp.map((s) => s.machine));
    // The shown machine follows the active space to another machine.
    const activeOn = sp.find((s) => s.active)?.machine ?? null;
    if (sp.some((s) => s.active)) this.lastOn.set(activeOn, sp.find((s) => s.active).id);
    // (The first look only notes where it is: the tab kept from last time stays.)
    if (activeOn !== this.activeOn) {
      if (this.activeOn !== undefined) this.showMachine(activeOn);
      this.activeOn = activeOn;
    }
    if (!machineNames.includes(this.tab)) this.showMachine(null);
    const m = this.tab;
    const rows = this.ordered().filter((r) => (r.w.machine ?? null) === m);
    const ag = this.agentsBySpace(sp);
    if (narrow()) return this.rail(t, rows, ag);

    const state = this.machineState(t, m);
    const live = machines().find((k) => k.name === m)?.layout;
    const loading = live === "loading" || (m && !live && this.machines.get(m)?.state === "connected")
      || sp.some((s) => (s.machine ?? null) === m && !this.shown.has(s.id));
    const shown = focused()?.agent;
    const sort = sortOf();
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(15)
      .when(machineNames.length > 1, (el) => el.child(this.machineTabs(t, machineNames)))
      .child(h_flex().h(34).flex_none().pl(16).pr(10).gap(2).items_center().text_size(13).text_color(t.dim)
        .child(div().flex_1().child(tr("Spaces")))
        .child(this.headButton(t, "search", "mods/workspace-chrome/search.svg", tr("Search"), () => run("mod.open", { name: "ray-picker" })))
        .child(this.headButton(t, "ag-sort", "mods/ray-sidebar/sort.svg", tr("Sort agents: {sort}", { sort: tr(sort.label) }),
          () => openOverlay({ mod: "ray-sidebar", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }))))
      .child(v_flex().id("sidebar-list").flex_1().min_h(0).px(8).pb(14).overflow_y_scrollbar().mode("always")
        // Letting go, anywhere in the list, ends a press on a space's line:
        // over another space's block it moves there; over its own it was a
        // click. Handled here, once, and not on each block: which of two
        // nested elements hears the release first isn't something to rely on.
        .on_mouse_up("left", (_e, cx) => this.release(ag, cx))
        // A press that starts no drag (the gap, New space) ends one left over;
        // so does a press outside the list.
        .on_mouse_move((e, cx) => this.paneAway(e, cx))
        .on_mouse_down("left", () => {
          if (!this.fresh) this.drag = null;
          this.fresh = false;
        })
        .on_mouse_down_out(() => { this.drag = null; this.paneDrag = null; })
        .when(Boolean(state), (el) => el.child(state))
        .when(loading && !rows.length, (el) => el.child(div().h(28).flex_none().px(8).text_size(14).text_color(t.dim).child(tr("Loading…"))))
        .children(blocks(rows).map((r, n) => this.spaceGroup(r, t, ag, n === 0, shown)))
        .when(!state, (el) => el.child(h_flex().id("space-new").h(30).flex_none().mt(8).px(8).gap(11).items_center().rounded(8)
          .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new", m ? { machine: m } : {}))
          .child(h_flex().size(18).flex_none().items_center().justify_center().child(svg("mods/workspace-chrome/plus.svg").size(13)))
          .child(tr("New space")))));
  }
}
