// Draws the stage view, in two shapes:
//   tall(): for the side panel, stages down, recent builds across.
//   wide(): for the big window, as Jenkins draws it: stages across, builds down,
//           an average row on top and a progress bar under a running build.
// Cells: green done, red failed, blue running (filling toward the stage's
// average and pulsing), grey aborted, blank not run.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { duration, human, progress, startedAt } from "./model.js";
import { tr } from "./i18n/i18n.js";

function look(t, kind) {
  return {
    ok: { bg: `${t.done}2e`, text: t.foreground },
    failed: { bg: `${t.blocked}40`, text: t.blocked },
    running: { bg: `${t.accent}26`, fill: `${t.accent}80`, text: t.foreground },
    unstable: { bg: `${t.working}38`, text: t.working },
    aborted: { bg: t.raised, text: t.dim },
    skipped: { bg: null, text: t.dim },
  }[kind] ?? { bg: t.raised, text: t.dim };
}

function cell(t, c, w, h, size) {
  const box = div().relative().w(w).h(h).flex_none().rounded(5).overflow_hidden().flex().items_center().justify_center();
  if (!c) return box;
  const s = look(t, c.kind);
  return box
    .when(Boolean(s.bg), (el) => el.bg(s.bg))
    .when(c.kind === "running", (el) => el.child(div().absolute().top(0).left(0).h(h).w(Math.max(6, w * (c.fill ?? 0.3))).bg(s.fill)
      .loop("opacity", { from: 0.45, to: 1, period: 1400 })))
    .child(div().text_size(size).text_color(s.text).child(c.kind === "skipped" ? "–" : duration(c.secs)));
}

function bar(t, w, share) {
  return div().relative().w(w).h(6).flex_none().rounded(3).overflow_hidden().bg(t.raised)
    .child(div().absolute().top(0).left(0).h(6).w(Math.max(4, w * share)).bg(t.accent)
      .loop("opacity", { from: 0.6, to: 1, period: 1400 }));
}

const buildColor = (t, b) => ({ ok: t.done, failed: t.blocked, running: t.accent }[b.kind] ?? t.dim);

// Side panel: name | average | one column per build.
export function tall(t, grid, { builds, col, onPick }) {
  const rows = grid.rows.slice(0, builds);
  const AVG = 56;
  const head = h_flex().h(40).flex_none().gap(4).items_end().pb(4).text_size(12).text_color(t.dim)
    .child(div().flex_1().min_w(0).child(tr("Stage")))
    .child(div().w(AVG).flex_none().text_right().child(tr("Average")))
    .children(rows.map(({ build: b }) => v_flex().id(`col-${b.number}`).w(col).flex_none().items_center().cursor_pointer()
      .on_click((_e, cx) => onPick?.(b, cx))
      .child(div().text_color(buildColor(t, b)).font_semibold().child(`#${b.number}`))
      .child(div().text_size(11).child(startedAt(b.started).time))));
  const line = (name, i) => h_flex().id(`stage-${i}`).h(30).flex_none().gap(4).items_center()
    .child(div().flex_1().min_w(0).truncate().text_color(t.muted).tooltip(name).child(name))
    .child(div().w(AVG).flex_none().text_right().text_size(12).text_color(t.dim).child(duration(grid.avg[i])))
    .children(rows.map((r) => cell(t, r.cells[i], col, 24, 12)));
  const total = h_flex().h(32).flex_none().gap(4).items_center().border_t(1).border_color(t.border).mt(4)
    .child(div().flex_1().min_w(0).text_color(t.foreground).child(tr("Total")))
    .child(div().w(AVG).flex_none().text_right().text_size(12).text_color(t.dim).child(duration(grid.avgTotal)))
    .children(rows.map(({ build: b }) => div().w(col).flex_none().text_center().text_size(12).text_color(buildColor(t, b))
      .child(b.kind === "running" ? `${Math.round((progress(b) ?? 0) * 100)}%` : human(b.duration))));
  return v_flex().flex_none().child(head).children(grid.stages.map(line)).child(total);
}

// Big window: Jenkins' stage view. `width` is the space for the whole grid.
export function wide(t, grid, { builds, width }) {
  const LEFT = 190;
  const n = Math.max(grid.stages.length, 1);
  const col = Math.max(84, Math.floor((width - LEFT) / n) - 4);
  const rows = grid.rows.slice(0, builds);
  const headCell = (name) => div().w(col).h(78).flex_none().flex().items_center().justify_center().px(6).rounded(5).bg(t.surface)
    .child(div().w_full().text_center().whitespace_normal().font_semibold().text_size(14).text_color(t.foreground).child(name));
  const avgCell = (secs) => div().w(col).h(48).flex_none().flex().items_center().justify_center().rounded(5).bg(t.surface)
    .text_size(14).text_color(t.muted).child(duration(secs));
  const left = (top, bottom) => v_flex().w(LEFT).flex_none().items_end().justify_center().pr(14).gap(2).child(top).child(bottom);
  const buildRow = ({ build: b, cells }) => {
    const at = startedAt(b.started);
    const share = b.kind === "running" ? progress(b) : null;
    return v_flex().flex_none().gap(4)
      .child(h_flex().gap(4).items_center()
        .child(h_flex().w(LEFT).flex_none().gap(10).items_center().pr(14)
          .child(div().px(8).h(22).flex().items_center().rounded(11).bg(`${buildColor(t, b)}33`).text_color(buildColor(t, b)).font_semibold().child(`#${b.number}`))
          .child(v_flex().flex_1().items_end().text_color(t.muted).child(div().child(at.day)).child(div().text_color(t.dim).child(at.time))))
        .children(cells.map((c) => cell(t, c, col, 60, 15))))
      .when(share !== null, (el) => el.child(h_flex().gap(4)
        .child(div().w(LEFT).flex_none().pr(14).text_right().text_size(12).text_color(t.dim)
          .child(tr("{done} / ~{total}", { done: human(b.duration), total: human(b.estimate) })))
        .child(bar(t, (col + 4) * n - 4, share))));
  };
  return v_flex().flex_none().gap(4)
    .child(h_flex().gap(4).child(div().w(LEFT).flex_none()).children(grid.stages.map(headCell)))
    .child(h_flex().gap(4)
      .child(left(div().text_color(t.foreground).child(tr("Average stage times:")),
        div().text_size(12.5).text_color(t.dim).child(grid.avgTotal ? tr("(full run time: ~{time})", { time: duration(grid.avgTotal) }) : "")))
      .children(grid.avg.map(avgCell)))
    .children(rows.map(buildRow));
}

export const spinner = (t, size) => svg("mods/workspace-chrome/spinner.svg").size(size).flex_none().text_color(t.accent).spin(900);
