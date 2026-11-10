// The request form: have one agent consult another without writing out how.
// Pick who does the asking, whom it asks (a new agent of an installed program,
// an hc template, or an agent already running), what kind of request it is,
// and write only the question. prompt.js writes the instruction.

import { div } from "gpui-kit";
import { v_flex, h_flex, Textarea } from "gpui-base";
import { avatar } from "./parts.js";
import { KINDS } from "./prompt.js";
import { tr } from "./i18n/i18n.js";

function chip(t, id, on, picture, label, tip, go) {
  return h_flex().id(id).flex_none().h(26).px(8).gap(6).items_center().rounded(13).border_1().text_size(12.5).cursor_pointer()
    .when(on, (el) => el.bg(`${t.accent}33`).border_color(t.accent).text_color(t.foreground))
    .when(!on, (el) => el.border_color(t.border).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .when(Boolean(tip), (el) => el.tooltip(tip))
    .on_click(go)
    .when(Boolean(picture), (el) => el.child(picture))
    .child(div().max_w(170).truncate().child(label));
}

const section = (t, title, body) => v_flex().gap(6)
  .child(div().text_size(12).font_medium().text_color(t.dim).child(title))
  .child(body);

// `form`: { from, target, kind, error, area, space (the one in view), allSenders, showRunning, allRunning,
//           senders: [{address, label, where, who, space}], targets: [{id, kind, name, who?, address?, space?}],
//           pick(field, value, cx), send(cx), close(cx) }
export function askForm(t, form) {
  const kind = KINDS.find((k) => k.id === form.kind) ?? KINDS[0];
  const news = form.targets.filter((x) => x.kind !== "agent");
  const running = form.targets.filter((x) => x.kind === "agent" && x.address !== form.from);
  // Many agents may be running: the ones of the space in view first, the rest
  // behind a "more" chip (one already picked stays in sight).
  const near = (list, picked, open) => (open ? list : list.filter((a) => a.space === form.space || picked(a)));
  const senders = near(form.senders, (a) => a.address === form.from, form.allSenders);
  const shownRunning = form.showRunning ? near(running, (x) => x.id === form.target, form.allRunning) : running.filter((x) => x.id === form.target);
  const more = (id, n, field) => chip(t, id, false, null, tr("{n} more", { n }), null, (_e, cx) => form.pick(field, true, cx));
  const target = (x) => chip(t, `tg-${x.id}`, form.target === x.id, x.who ? avatar(t, x.who, 16) : null, x.name, x.where ?? null, (_e, cx) => form.pick("target", x.id, cx));
  return v_flex().size_full().min_h(0)
    .child(h_flex().h(40).flex_none().px(8).gap(6).items_center().border_b(1).border_color(t.border)
      .child(div().id("ask-back").size(26).flex_none().flex().items_center().justify_center().rounded(6).text_size(16).text_color(t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => form.close(cx)).child("‹"))
      .child(div().flex_1().text_size(14.5).font_bold().text_color(t.foreground).child(tr("Have an agent ask another"))))
    .child(v_flex().id("ask-form").flex_1().min_h(0).p(12).gap(14).overflow_y_scrollbar()
      .child(section(t, tr("Who asks"), form.senders.length
        ? h_flex().gap(6).flex_wrap().children(senders.map((a) => chip(t, `fr-${a.address}`, form.from === a.address, avatar(t, a.who, 16), a.label, a.where, (_e, cx) => form.pick("from", a.address, cx))))
          .when(senders.length < form.senders.length, (el) => el.child(more("fr-more", form.senders.length - senders.length, "allSenders")))
        : div().text_size(12.5).text_color(t.dim).child(tr("No agent is running."))))
      .child(section(t, tr("Whom it asks"), v_flex().gap(8)
        .child(h_flex().gap(6).flex_wrap().children(news.map(target)))
        .when(running.length > 0, (el) => el
          .child(h_flex().gap(6).flex_wrap()
            .when(!form.showRunning, (x) => x.child(chip(t, "tg-running", false, null, tr("An agent already running…"), null, (_e, cx) => form.pick("showRunning", true, cx))))
            .when(Boolean(form.showRunning), (x) => x.child(div().w_full().text_size(11.5).text_color(t.dim).child(tr("Already running"))))
            .children(shownRunning.map(target))
            .when(Boolean(form.showRunning) && shownRunning.length < running.length, (x) => x.child(more("tg-more", running.length - shownRunning.length, "allRunning")))))))
      .child(section(t, tr("What for"), h_flex().gap(6).flex_wrap()
        .children(KINDS.map((k) => chip(t, `kd-${k.id}`, kind.id === k.id, null, tr(k.label), null, (_e, cx) => form.pick("kind", k.id, cx))))))
      .child(section(t, tr(kind.hint), div().px(10).py(8).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(13.5).child(Textarea.new(form.area))))
      .when(Boolean(form.error), (el) => el.child(div().whitespace_normal().text_size(12.5).text_color(t.blocked).child(form.error)))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).whitespace_normal().text_size(12).text_color(t.dim)
          .child(tr("The agent is told how to start or reach the other one, how the answer comes back, and to sum it up for you.")))
        .child(div().id("ask-send").flex_none().px(13).h(34).flex().items_center().rounded(8).bg(t.accent).text_size(13).font_medium().text_color("#ffffff").cursor_pointer()
          .hover((s) => s.opacity(0.85)).on_click((_e, cx) => form.send(cx)).child(tr("Send")))));
}
