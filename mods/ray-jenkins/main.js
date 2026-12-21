// Jenkins builds through the `jk` CLI, for people who have it. One mod, four
// shapes, chosen by props().view:
//   (none)   the status bar chip: what's building, else how many pipelines'
//            last build failed, else a quiet "Jenkins"; nothing without jk.
//            A click opens the side panel (or, in a layout without it, "list").
//            It also posts a notification when a build finishes.
//   "list"   a popup listing every pipeline's last build.
//   "panel"  the side panel: pipelines by jk's groups; one of them opens its
//            stage view (recent builds, stages, averages), its log in a
//            terminal below, the build in the browser, or the big view.
//   "stages" the big view: Jenkins' stage view in a window.
// They share what jk answered (store.js), so jk runs once for all of them.

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, props, notify, openOverlay, closeOverlay, run, focused, layout, shared, setShared } from "herdr";
import { openJob, logArgv } from "./jobs.js";
import { store, freshList, loadGroups, loadBuilds, buildsOf, focusPipeline } from "./store.js";
import { buildGrid, human, progress, seconds, startedAt } from "./model.js";
import { tall, wide, spinner } from "./grid.js";
import { tr } from "./i18n/i18n.js";
import { ringColor, ringOut, ringProbe } from "./focus-ring.js";

const IDLE_MS = 60_000;     // jk list when nothing runs
const BUSY_MS = 15_000;     // jk list while something runs
const TICK_MS = 10_000;     // what's due: the list, running builds
const WATCH_MS = 1_000;     // redraw when another copy got news
const BUILDS = 5;
const CHIP_MAX = 3;         // running builds named in the chip
const CHIP_WIDEST = 620;
const CHIP_BLOCK = "jenkins"; // the chip's block in the layout
const ROW = 30;
const LIST_WIDTH = 452;
const LIST_MAX = 480;
const listHeight = (count) => Math.min(LIST_MAX, ROW * Math.max(count, 1));

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

function finished(before, now) {
  if (!before || now.kind === "running" || now.kind === "other") return false;
  return before.build !== now.build || before.kind === "running";
}

const STATUS = () => ({ ok: tr("Success"), failed: tr("Failed"), running: tr("Running") });
const colorOf = (t, kind) => ({ running: t.accent, ok: t.done, failed: t.blocked }[kind] ?? t.dim);
const dot = (color) => div().size(7).flex_none().rounded(4).bg(color);

const LOGO = "mods/ray-jenkins/jenkins.svg";
const LOGO_W = 22; // logo 16 + gap 6

export default class Jenkins extends View {
  init(_props, cx) {
    this.view = props()?.view ?? (props()?.list ? "list" : "chip");
    this.selected = props()?.name ?? null;
    this.picked = null; // a build number picked in the panel, else the newest
    this.seen = null;
    this.version = -1;
    this.width = 0;
    loadGroups();
    this.tick(cx);
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    cx.timer.every(WATCH_MS, (cx) => this.watch(cx));
  }

  rows() {
    return store.list.state === "ready" ? store.list.rows : [];
  }

  tick(cx) {
    const busy = this.rows().some((r) => r.kind === "running");
    const jobs = [freshList(busy ? BUSY_MS : IDLE_MS)];
    if (this.selected && (this.view === "panel" || this.view === "stages")) jobs.push(loadBuilds(this.selected, BUILDS));
    cx.spawn(async (cx) => {
      await Promise.all(jobs).catch(() => null);
      this.watch(cx);
    });
  }

  watch(cx) {
    if (store.version === this.version) return;
    this.version = store.version;
    if (this.view === "chip") {
      this.onList();
      this.fit();
    }
    if (this.view === "panel" && store.focus) {
      this.selected = store.focus;
      this.picked = null;
      store.focus = null;
      loadBuilds(this.selected, BUILDS);
    }
    cx.notify();
  }

  // The chip's job on news: say which builds finished, and whether jk is here
  // at all (the tab bar hides the Builds button without it).
  onList() {
    const { state, rows = [] } = store.list;
    if (state !== "loading") {
      const available = state !== "missing";
      if (shared("ray.jenkins.available") !== available) setShared("ray.jenkins.available", available);
    }
    if (state !== "ready") return;
    const before = this.seen;
    this.seen = Object.fromEntries(rows.map((r) => [r.name, r]));
    if (!before) return;
    for (const now of rows) {
      if (!finished(before[now.name], now)) continue;
      const failed = now.kind === "failed";
      notify({
        title: tr(failed ? "Build failed: {name}" : "Build finished: {name}", { name: now.name }),
        body: `#${now.build} · ${human(now.duration)}`,
        level: failed ? "error" : "success",
      });
    }
  }

  // ---- chip -----------------------------------------------------------

  openFromChip(running) {
    const body = find(layout(), "panel-body");
    if (find(body, "builds")) {
      if (!find(layout(), "panel")?.hidden && body.active === "builds") {
        run("layout.hide", { id: "panel" });
        return;
      }
      focusPipeline(running.length === 1 ? running[0].name : null);
      run("layout.select", { stack: "panel-body", child: "builds" });
      run("layout.show", { id: "panel" });
      return;
    }
    // A popup opens downward from the pointer and the status bar is the
    // window's bottom edge, so it opens above the press instead.
    const height = 46 + listHeight(this.rows().length);
    const p = this.pressedAt;
    openOverlay({
      mod: "ray-jenkins",
      kind: "popup",
      width: LIST_WIDTH,
      height,
      ...(p ? { at: { x: Math.max(8, p.x - LIST_WIDTH + 80), y: Math.max(8, p.y - height - 14) } } : {}),
      props: { view: "list" },
    });
  }

  // What the chip says, as [mark, text] pairs: every running build with how
  // long it has run (up to CHIP_MAX of them, then "+n"), else the failures,
  // else a quiet "Jenkins". null: nothing to show.
  chipParts() {
    const { state } = store.list;
    // Turned off in ray-toggles: no chip, the watching goes on.
    if (state === "missing" || state === "loading" || (shared("ray.menus.hidden") ?? []).includes("bar:jenkins")) return null;
    if (state === "offline") return [["off", "Jenkins –"]];
    const rows = this.rows();
    const running = rows.filter((r) => r.kind === "running");
    if (running.length) {
      const since = (Date.now() - store.listAt) / 1000;
      const parts = running.slice(0, CHIP_MAX).map((r) => {
        const secs = seconds(r.duration);
        return ["run", secs === null ? r.name : `${r.name} · ${tr("{n} min", { n: Math.floor((secs + since) / 60) })}`];
      });
      if (running.length > CHIP_MAX) parts.push(["more", `+${running.length - CHIP_MAX}`]);
      return parts;
    }
    const failed = rows.filter((r) => r.kind === "failed");
    return failed.length ? [["failed", tr("{n} failed", { n: failed.length })]] : [["ok", "Jenkins"]];
  }

  // The chip's block is as wide as what it says (1px with nothing to say), so
  // the rest of the status bar keeps the room.
  fit() {
    const block = find(layout(), CHIP_BLOCK);
    if (!block) return;
    const parts = this.chipParts();
    const wide = (text) => [...text].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e7f ? 13.5 : 7.6), 0);
    const px = parts ? Math.min(CHIP_WIDEST, Math.ceil(28 + LOGO_W + parts.reduce((n, [mark, text]) => n + (mark === "more" ? 0 : 18) + wide(text), 0) + 14 * (parts.length - 1))) : 1;
    if (Math.abs((block.size?.px ?? 0) - px) > 2) run("layout.resize", { id: CHIP_BLOCK, px });
  }

  chip(t) {
    const { state, error } = store.list;
    const parts = this.chipParts();
    // The block's width follows at once when the chip is turned off or on.
    if (Boolean(parts) !== this.chipShown) { this.chipShown = Boolean(parts); this.fit(); }
    if (!parts) return div();
    const rows = this.rows();
    const running = rows.filter((r) => r.kind === "running");
    const failed = rows.filter((r) => r.kind === "failed");
    const logo = image(LOGO).size(16).flex_none().when(state === "offline", (el) => el.opacity(0.4));
    const body = state === "offline"
      ? [dot(t.dim), div().text_color(t.dim).child("Jenkins –")]
      : running.length
        ? parts.map(([mark, text]) => h_flex().gap(6).items_center().flex_none()
          .when(mark === "run", (el) => el.child(spinner(t, 12)))
          .child(div().text_color(mark === "run" ? t.foreground : t.dim).child(text)))
        : failed.length
          ? [dot(t.blocked), div().text_color(t.blocked).child(tr("{n} failed", { n: failed.length }))]
          : [dot(t.done), div().child("Jenkins")];
    return h_flex()
      .id("jenkins")
      .min_w(0)
      .gap(running.length ? 14 : 6)
      .items_center()
      .cursor_pointer()
      .hover((s) => s.text_color(t.foreground))
      .tooltip(state === "offline" ? tr("Jenkins unreachable: {error}", { error }) : tr("Jenkins builds"))
      .on_mouse_down("left", (e) => { this.pressedAt = e.position; })
      .on_click(() => this.openFromChip(running))
      .children(running.length ? [logo, ...body] : [body[0], logo, ...body.slice(1)]);
  }

  // ---- pipeline rows (popup and panel) ----------------------------------

  jobRow(t, r, onClick, tip) {
    return h_flex()
      .id(`job-${r.name}`)
      .h(ROW)
      .flex_none()
      .px(8)
      .gap(9)
      .rounded(6)
      .items_center()
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(tip)
      .on_click(onClick)
      .child(r.kind === "running" ? spinner(t, 11) : dot(colorOf(t, r.kind)))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.name))
      .child(div().flex_none().text_color(t.muted).child(r.build ? `#${r.build}` : ""))
      .child(div().w(74).flex_none().text_color(t.dim).child(human(r.duration)))
      .child(div().w(84).flex_none().text_color(t.dim).child(r.started));
  }

  note(t, text) {
    return div().px(8).py(6).text_color(t.dim).truncate().child(text);
  }

  stateNote(t) {
    const { state, error } = store.list;
    if (state === "loading") return this.note(t, tr("Loading…"));
    if (state === "offline") return this.note(t, tr("Jenkins unreachable: {error}", { error }));
    if (state === "missing") return this.note(t, tr("jk isn't installed."));
    return null;
  }

  list(t) {
    const rows = this.rows();
    const close = () => {
      const overlay = props()?.overlay;
      if (overlay) closeOverlay(overlay);
    };
    return v_flex()
      .size_full()
      .p(5)
      .bg(t.popover)
      .text_size(13.5)
      .child(div().px(8).pt(4).pb(6).text_size(12.5).text_color(t.dim).child(tr("Jenkins builds")))
      // A popup takes its content's height: the list gets a fixed one (a
      // flex_1 list would shrink to nothing and leave only the title).
      .child(v_flex().id("jobs").flex_none().h(rows.length ? listHeight(rows.length) : ROW).overflow_y_scrollbar()
        .when(!rows.length, (el) => el.child(this.stateNote(t) ?? div()))
        .children(rows.map((r) => this.jobRow(t, r, () => { openJob(r.name); close(); }, tr("Open in the browser")))));
  }

  // ---- side panel --------------------------------------------------------

  select(name, cx) {
    this.selected = name;
    this.picked = null;
    this.tick(cx);
    cx.notify();
  }

  pipelines(t) {
    const rows = this.rows();
    const note = this.stateNote(t);
    if (note && !rows.length) return v_flex().p(6).child(note);
    const byName = new Map(rows.map((r) => [r.name, r]));
    const grouped = (store.groups ?? []).map((g) => ({ name: g.name, rows: g.pipelines.map((n) => byName.get(n)).filter(Boolean) }));
    const inGroups = new Set(grouped.flatMap((g) => g.rows.map((r) => r.name)));
    const rest = rows.filter((r) => !inGroups.has(r.name));
    const sections = [
      { name: tr("Running"), rows: rows.filter((r) => r.kind === "running") },
      ...grouped,
      ...(rest.length ? [{ name: grouped.length ? tr("Other") : "", rows: rest }] : []),
    ].filter((s) => s.rows.length);
    return v_flex().id("pipelines").flex_1().min_h(0).overflow_y_scrollbar().px(5).pb(8)
      .children(sections.map((s) => v_flex().flex_none()
        .when(Boolean(s.name), (el) => el.child(div().px(8).pt(10).pb(3).text_size(12).text_color(t.dim).child(s.name.toUpperCase())))
        .children(s.rows.map((r) => this.jobRow(t, r, (_e, cx) => this.select(r.name, cx), tr("Stage view"))))));
  }

  button(t, id, label, action) {
    return div().id(id).flex_none().px(9).h(26).flex().items_center().rounded(6).border_1().border_color(t.border)
      .text_size(12.5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(action)
      .child(label);
  }

  showLog(name, number) {
    const argv = logArgv(name, number, tr("Log ended. This is a shell now."));
    if (focused()?.pane) run("pane.split", { direction: "down", argv });
    else run("tab.new", { argv, name: `${name} #${number}` });
  }

  openBig(name) {
    openOverlay({ mod: "ray-jenkins", kind: "window", key: "ray-jenkins-stages", width: 0.9, height: 620, props: { view: "stages", name } });
  }

  summary(t, b) {
    const share = b.kind === "running" ? progress(b) : null;
    const at = startedAt(b.started);
    return v_flex().flex_none().gap(4).px(12).pt(10).pb(8)
      .child(h_flex().gap(8).items_center()
        .child(b.kind === "running" ? spinner(t, 12) : dot(colorOf(t, b.kind)))
        .child(div().font_semibold().text_color(t.foreground).child(`#${b.number}`))
        .child(div().text_color(colorOf(t, b.kind)).child(STATUS()[b.kind] ?? b.status))
        .child(div().text_color(t.dim).child(b.kind === "running" ? tr("{done} / ~{total}", { done: human(b.duration), total: human(b.estimate) || "?" }) : human(b.duration))))
      .child(div().truncate().text_size(12.5).text_color(t.muted).child([`${at.day} ${at.time}`, b.cause].filter((x) => x.trim()).join(" · ")))
      .when(b.params.length > 0, (el) => el.child(div().id("params").truncate().text_size(12.5).text_color(t.dim)
        .tooltip(b.params.map((p) => `${p.key}=${p.value}`).join("\n"))
        .child(b.params.map((p) => `${p.key}=${p.value}`).join(" · "))))
      .when(share !== null, (el) => el.child(div().pt(4).child(
        div().relative().w_full().h(6).rounded(3).overflow_hidden().bg(t.raised)
          .child(div().absolute().top(0).left(0).h(6).w(Math.max(4, (this.width - 26) * share)).bg(t.accent)
            .loop("opacity", { from: 0.6, to: 1, period: 1400 })))));
  }

  pipeline(t) {
    const name = this.selected;
    const builds = buildsOf(name, BUILDS);
    if (!builds.length) return v_flex().p(6).child(this.stateNote(t) ?? this.note(t, tr("Loading…")));
    const current = builds.find((b) => b.number === this.picked) ?? builds[0];
    const columns = this.width >= 520 ? 4 : 3;
    return v_flex().id("pipeline").flex_1().min_h(0).overflow_y_scrollbar()
      .child(this.summary(t, current))
      .child(h_flex().flex_none().gap(6).px(12).pb(10).border_b(1).border_color(t.border)
        .child(this.button(t, "log", tr("Log"), () => this.showLog(name, current.number)))
        .child(this.button(t, "browser", tr("Browser"), () => openJob(name, current.number)))
        .child(this.button(t, "big", tr("Big view"), () => this.openBig(name))))
      .child(div().flex_none().px(12).pt(6).pb(10).child(tall(t, buildGrid(builds), {
        builds: columns,
        col: 62,
        onPick: (b, cx) => { this.picked = b.number; cx.notify(); },
      })));
  }

  panel(t) {
    const name = this.selected;
    return v_flex()
      .id("ray-builds")
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .bg(t.background)
      .border_1()
      .border_color(ringColor(this, t.border)).on_mouse_down_out(ringOut(this)).child(ringProbe(this))
      .text_color(t.foreground)
      .text_size(13.5)
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) >= 1) { this.width = size.width; cx.notify(); } })
      .child(h_flex().h(42).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
        .when(Boolean(name), (el) => el.child(div().id("back").flex_none().size(24).flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tr("All pipelines"))
          .on_click((_e, cx) => this.select(null, cx)).child("‹")))
        .child(div().flex_1().min_w(0).truncate().pl(name ? 0 : 4).font_semibold().child((name ?? tr("Builds"))))
        .child(div().id("refresh").flex_none().size(24).flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tr("Refresh"))
          .on_click((_e, cx) => { freshList(0); if (name) loadBuilds(name, BUILDS); cx.notify(); })
          .child("↻")))
      .child(name ? this.pipeline(t) : this.pipelines(t));
  }

  // ---- big view ------------------------------------------------------------

  stages(t) {
    const name = this.selected;
    const builds = buildsOf(name, BUILDS);
    const close = () => {
      const overlay = props()?.overlay;
      if (overlay) closeOverlay(overlay);
    };
    const stop = (_e, cx) => cx.stop_propagation();
    return v_flex()
      .id("ray-stages")
      .size_full()
      .bg(t.background)
      .text_color(t.foreground)
      .text_size(13.5)
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) >= 1) { this.width = size.width; cx.notify(); } })
      .child(h_flex().h(42).flex_none().px(14).gap(10).items_center().border_b(1).border_color(t.border).bg(t.chrome)
        .child(div().font_semibold().child(name))
        .child(div().text_color(t.dim).child(tr("Stage view")))
        .child(div().flex_1())
        .child(div().id("big-refresh").size(26).flex().items_center().justify_center().rounded(6).text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop)
          .on_click((_e, cx) => { freshList(0); loadBuilds(name, BUILDS); cx.notify(); }).child("↻"))
        .child(div().id("big-close").size(26).flex().items_center().justify_center().rounded(6).text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop)
          .on_click(close).child("✕")))
      .child(builds.length
        ? v_flex().id("stages-body").flex_1().min_h(0).overflow_y_scrollbar().p(16)
          .child(wide(t, buildGrid(builds), { builds: BUILDS, width: Math.max(600, this.width - 32) }))
        : v_flex().p(16).child(this.stateNote(t) ?? this.note(t, tr("Loading…"))));
  }

  render(cx) {
    const t = theme();
    if (this.view === "list") return this.list(t);
    if (this.view === "panel") return this.panel(t);
    if (this.view === "stages") return this.stages(t);
    return h_flex()
      .size_full()
      .min_w(0)
      .px(14)
      .items_center()
      .justify_end()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13.5)
      .text_color(t.muted)
      .child(this.chip(t));
  }
}
