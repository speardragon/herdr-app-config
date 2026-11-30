// 개요: one agent's tokens, context, activity and what it is doing now; or, for all
// agents, who needs you and a table of everyone.

import { div } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { alpha, button, card, empty, icon, kindColor, mongoLeaf, pill, programIcon, scrollArea, sectionTitle, stackBar, statusColor, statusGlyph, subGlyph, STATUS_LABEL, STATUS_RANK } from "./kit.js";
import { KINDS, isMongo, kindOf, toolTarget, toolTitle } from "../lib/tools.js";
import { callStatus, isHumanPrompt, turnDetail } from "../lib/session.js";
import { clip, clock12, dayFull, dayOf, firstLine, fmtDur, fmtInt, fmtK, relTime, sum } from "../lib/format.js";
import { relPath } from "../lib/paths.js";
import { subsCard } from "./subs.js";
import { stageView } from "./stage/index.js";
import { budget } from "./stage/rich.js";
import { BUBBLE_MAX, CHAT, agentAvatar, aiText, meAvatar, mineText, promptImages, thinking } from "./prompts.js";

const stat = (label, value, sub, t, extra = null) =>
  card(t).flex_1().min_w(170).p(14).gap(6)
    .child(div().text_size(11.5).text_color(t.dim).child(label))
    .child(div().text_size(22).font_semibold().text_color(t.foreground).child(value))
    .when(Boolean(sub), (e) => e.child(div().text_size(11.5).text_color(t.dim).child(sub)))
    .when(Boolean(extra), (e) => e.child(extra));

function windowOf(session, ctx) {
  if (session.win) return session.win;
  if (/\[1m\]|1m/i.test(session.model ?? "") || ctx > 200000) return 1000000;
  return 200000;
}

function tokenCard(session, usage, t) {
  const total = usage.in + usage.out + usage.cr + usage.cw;
  const parts = [
    { value: usage.cr, color: t.ansi4, label: "캐시 읽기" },
    { value: usage.cw, color: t.ansi6, label: "캐시 쓰기" },
    { value: usage.in, color: t.ansi3, label: "입력" },
    { value: usage.out, color: t.ansi5, label: "출력" },
  ];
  const hit = usage.cr + usage.in + usage.cw ? Math.round((usage.cr / (usage.cr + usage.in + usage.cw)) * 100) : 0;
  return stat("토큰", fmtK(total), `캐시 적중 ${hit}%`, t, v_flex().gap(6).mt(2)
    .child(stackBar(parts, t, 6))
    .child(h_flex().gap(10).flex_wrap().children(parts.filter((p) => p.value).map((p) => h_flex().gap(4).items_center()
      .child(div().size(7).rounded(2).bg(p.color)).child(div().text_size(10.5).text_color(t.dim).child(`${p.label} ${fmtK(p.value)}`))))));
}

function contextCard(session, t) {
  const ctx = session.ctx ?? 0;
  const win = windowOf(session, ctx);
  const ratio = Math.min(1, ctx / win);
  const color = ratio > 0.85 ? t.del : ratio > 0.6 ? t.blocked : t.ansi2;
  return stat("컨텍스트", `${Math.round(ratio * 100)}%`, `${fmtK(ctx)} / ${fmtK(win)}${session.compacts.length ? ` · 압축 ${session.compacts.length}번` : ""}`, t,
    div().w_full().h(6).mt(2).rounded(3).bg(t.raised).child(div().h_full().rounded(3).bg(color).w(`${Math.max(2, ratio * 100)}%`)));
}

function activityCard(session, d, t) {
  const active = sum(Object.values(session.turnDur));
  const prompts = session.prompts.filter(isHumanPrompt).length;
  return stat("활동", `${fmtInt(d.calls.length)}번`, `프롬프트 ${prompts}개${active ? ` · 일한 시간 ${fmtDur(active / 1000)}` : ""}`, t, kindBar(d.calls, t));
}

function kindBar(calls, t) {
  const counts = {};
  for (const c of calls) counts[kindOf(c)] = (counts[kindOf(c)] ?? 0) + 1;
  const parts = Object.keys(KINDS).map((k) => ({ value: counts[k] ?? 0, color: t.kind[k], label: KINDS[k].label }));
  return v_flex().gap(6).mt(2).child(stackBar(parts, t, 6))
    .child(h_flex().gap(10).flex_wrap().children(parts.filter((p) => p.value).map((p) => h_flex().gap(4).items_center()
      .child(div().size(7).rounded(2).bg(p.color)).child(div().text_size(10.5).text_color(t.dim).child(`${p.label} ${p.value}`)))));
}

function filesCard(d, t) {
  const add = sum(d.files, (f) => f.add);
  const del = sum(d.files, (f) => f.del);
  return stat("변경", `${d.files.length}개 파일`, null, t, h_flex().gap(8).font_family(t.mono).text_size(12)
    .child(div().text_color(t.add).child(`+${fmtInt(add)}`)).child(div().text_color(t.del).child(`−${fmtInt(del)}`)));
}

function callLine(call, address, status, ctx, t, rel) {
  const kind = kindOf(call);
  const mongo = isMongo(call);
  return h_flex().id(`now-${call.id}`).w_full().gap(10).items_center().px(12).py(10).rounded(9).cursor_pointer().bg(t.raised).hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => ctx.openCall(address, call.id, cx))
    .child(mongo ? mongoLeaf(15) : icon(KINDS[kind]?.icon ?? "bot", 15, kindColor(t, kind)))
    .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child(toolTitle(call)))
    .child(div().flex_1().min_w(0).truncate().font_family(t.mono).text_size(12).text_color(t.muted).child(toolTarget(call, rel)))
    .when(status === "running", (e) => e.child(icon("spinner", 12, t.working).spin(900)).child(div().text_size(11.5).text_color(t.working).child(fmtDur((Date.now() - call.ts) / 1000))))
    .when(status === "pending", (e) => e.child(pill("승인 대기", t.blocked, t)))
    .child(icon("chevron-right", 13, t.dim));
}

function nowCard(ctx, d, t) {
  const { agent, session, scope } = ctx;
  const term = ctx.terms?.[scope];
  const open = [...d.calls].reverse().find((c) => !c.result);
  const status = open ? callStatus(open, session, agent.status) : null;
  const last = d.calls[d.calls.length - 1];
  const reply = session.replies[session.replies.length - 1];
  const rel = (p) => relPath(p, term?.foreground?.cwd ?? session.cwd, ctx.home);
  const title = agent.status === "blocked" ? (agent.sub ? "답을 기다려요" : "당신의 답을 기다려요") : agent.status === "working" ? "지금 하는 일" : "마지막으로 한 일";
  return card(t).p(16).gap(10)
    .child(h_flex().gap(8).items_center()
      .child(agent.sub ? subGlyph(agent, t) : statusGlyph(agent.status, t, true))
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child(title))
      .when(Boolean(term?.report?.msg) && agent.status === "working", (e) => e.child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.working).child(term.report.msg))))
    .when(Boolean(open && (status === "running" || status === "pending")), (e) => e.child(callLine(open, scope, status, ctx, t, rel)))
    .when(!(open && (status === "running" || status === "pending")) && Boolean(last), (e) => e.child(callLine(last, scope, "ok", ctx, t, rel)))
    .when(Boolean(reply) && agent.status !== "working", (e) => e.child(v_flex().gap(6).p(12).rounded(9).border(1).border_color(t.border)
      .child(div().text_size(11).text_color(t.dim).child(`마지막 답변 · ${relTime(reply.ts)}`))
      .child(div().text_size(12.5).max_h(180).overflow_hidden().child(TextView.markdown(`reply-${reply.n}`, clip(reply.text, 1200))))));
}

function turnsCard(ctx, d, t) {
  const turns = d.turns.filter((x) => isHumanPrompt(x.prompt)).slice(-6).reverse();
  if (!turns.length) return null;
  return v_flex().w_full()
    .child(sectionTitle("최근 프롬프트", t))
    .child(v_flex().gap(2).children(turns.map((turn) => h_flex().id(`turn-${turn.prompt.n}`).w_full().gap(10).items_center().px(10).py(8).rounded(8).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        ctx.setSel({ prompt: turn.prompt.n }, cx);
        ctx.pickLens("prompts", cx);
      })
      .child(div().px(5).h(16).rounded(4).bg(t.raised).text_size(10.5).font_semibold().text_color(t.muted).flex().items_center().child(`#${turn.prompt.n}`))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(firstLine(turn.prompt.display ?? turn.prompt.text) || "이미지"))
      .child(div().text_size(11).text_color(t.dim).child(`호출 ${turn.calls}`))
      .child(div().w(64).text_right().text_size(11).text_color(t.dim).child(relTime(turn.start))))));
}

function topFiles(ctx, d, t) {
  if (!d.files.length) return null;
  const rel = (p) => relPath(p, ctx.terms?.[ctx.scope]?.foreground?.cwd ?? ctx.session.cwd, ctx.home);
  return v_flex().w_full()
    .child(sectionTitle("바뀐 파일", t))
    .child(v_flex().gap(2).children(d.files.slice(0, 6).map((f) => h_flex().id(`of-${f.path}`).w_full().gap(10).items_center().px(10).py(7).rounded(8).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => ctx.openFile(f.path, cx))
      .child(div().w(14).text_size(11).font_semibold().text_color(f.status === "A" ? t.add : t.blocked).child(f.status))
      .child(div().flex_1().min_w(0).truncate().font_family(t.mono).text_size(12).text_color(t.foreground).child(rel(f.path)))
      .child(div().font_family(t.mono).text_size(11).text_color(t.add).child(`+${f.add}`))
      .child(div().font_family(t.mono).text_size(11).text_color(t.del).child(`−${f.del}`)))));
}

function agentOverview(ctx, t) {
  const { session } = ctx;
  if (!session || (!session.loaded && !session.calls.length)) return empty("기록을 읽는 중이에요", null, t, "hourglass");
  if (session.note) return empty("기록을 볼 수 없어요", null, t, "info");
  const d = ctx.store.derived(session);
  return scrollArea("overview-scroll", v_flex().p(18).gap(16)
    .child(h_flex().w_full().gap(12).flex_wrap().items_stretch()
      .child(tokenCard(session, d.usage, t))
      .child(contextCard(session, t))
      .child(activityCard(session, d, t))
      .child(filesCard(d, t)))
    .child(session.prompts.length ? convoCard(ctx, t) : nowCard(ctx, d, t))
    .child(subsCard(ctx, t) ?? div())
    .child(session.prompts.length ? div() : turnsCard(ctx, d, t) ?? div())
    .child(topFiles(ctx, d, t) ?? div()));
}

// ---------- 대화: the last turns as a chat, the calls between answers as a carousel ----------

const OV_TURNS = 3;
const TIME_W = 56;
const TIME = "#8E8E93";
const TC_LINE = "#2C2D31";
const SWIPE = 90; // px of sideways wheel that turns one card
const SWIPE_REST = 380; // ms after a turn before the next — one swipe, one card
const swipes = new Map(); // carousel key → { dx, at } (wheel deltas between frames)

const stamp = (ts, extra = null) => v_flex().w(TIME_W).flex_none().pb(2).text_size(10.5).text_color(TIME)
  .when(Boolean(extra), (e) => e.child(div().child(extra ?? "")))
  .when(Boolean(ts), (e) => e.child(div().child(clock12(ts))));

const dayLine = (ts) => h_flex().w_full().py(4).justify_center()
  .child(h_flex().h(24).px(12).items_center().rounded(12).bg("#1C1C1E").child(div().text_size(11.5).font_medium().text_color("#C7C7CC").child(dayFull(ts))));

// Newest first: 1 is the latest call.
// - the card on screen is kept by call id, so a new call doesn't move it; null follows the newest
function carousel(key, run, live, ctx, t) {
  const { session, agent, scope } = ctx;
  const calls = [...run].reverse();
  const open = Boolean(ctx.ui(`tc:${key}:open`, live));
  const at = Math.max(0, calls.findIndex((c) => c.id === ctx.ui(`tc:${key}:id`, null)));
  const status = (c) => callStatus(c, session, agent.status);
  const running = calls.some((c) => ["running", "pending"].includes(status(c)));
  const go = (k, cx) => {
    k = Math.max(0, Math.min(calls.length - 1, k));
    ctx.setUi(`tc:${key}:open`, true, cx);
    ctx.setUi(`tc:${key}:id`, k === 0 ? null : calls[k].id, cx);
  };
  const names = [...new Set(calls.map((c) => toolTitle(c)))].slice(0, 4).join(" · ");
  const navBtn = (id, name, k, off) => div().id(`${key}-${id}`).size(26).flex_none().rounded(6).flex().items_center().justify_center()
    .when(!off, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => go(k, cx)))
    .child(icon(name, 14, off ? alpha(t.dim, 0.4) : t.muted));
  const head = h_flex().w_full().gap(10).items_center().pl(6).pr(6).py(6)
    .child(h_flex().id(`${key}-toggle`).flex_none().max_w(300).gap(7).items_center().px(6).py(4).rounded(7).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => ctx.setUi(`tc:${key}:open`, !open, cx))
      .child(icon(open ? "chevron-down" : "chevron-right", 13, t.muted))
      .child(running ? icon("spinner", 12, t.working).spin(900) : icon("terminal", 13, t.muted))
      .child(div().flex_none().text_size(12.5).text_color(t.muted).child("한 일"))
      .child(div().flex_none().text_size(12.5).font_semibold().text_color(t.foreground).child(String(calls.length)))
      .child(div().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(names)))
    .child(h_flex().flex_1().min_w(0).gap(3).flex_wrap().items_center().children(calls.map((c, k) => {
      const color = kindColor(t, kindOf(c), isMongo(c));
      const on = open && k === at;
      return div().id(`${key}-tick-${k}`).w(9).h(on ? 18 : 14).flex_none().rounded(2).cursor_pointer()
        .bg(alpha(color, on ? 1 : 0.45)).hover((s) => s.bg(alpha(color, 0.8)))
        .when(status(c) === "error", (e) => e.border(1).border_color(t.blocked))
        .when(on, (e) => e.border(1).border_color("#000000"))
        .on_click((_e, cx) => go(k, cx));
    })))
    .when(open, (e) => e
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${at + 1} / ${calls.length}`))
      .child(navBtn("prev", "chevron-left", at - 1, at === 0))
      .child(navBtn("next", "chevron-right", at + 1, at === calls.length - 1)));
  const box = v_flex().w_full().max_w(BUBBLE_MAX).rounded(12).border(1).border_color(running ? alpha(t.working, 0.5) : TC_LINE).bg("#121316").child(head);
  if (!open) return box;
  const call = calls[at];
  return box.child(v_flex().id(`${key}-view`).w_full().gap(10).px(14).pt(12).pb(12).border_t(1).border_color(TC_LINE)
    // A sideways swipe turns the card; up and down still scroll the page.
    .on_scroll_wheel((e, cx) => {
      const dx = e?.delta?.x ?? 0;
      const dy = e?.delta?.y ?? 0;
      if (Math.abs(dx) <= Math.abs(dy)) return;
      const sw = swipes.get(key) ?? { dx: 0, at: 0 };
      if (Date.now() - sw.at < SWIPE_REST) return;
      sw.dx += dx;
      if (Math.abs(sw.dx) >= SWIPE) {
        const k = at + (sw.dx < 0 ? 1 : -1);
        sw.dx = 0;
        sw.at = Date.now();
        if (k >= 0 && k < calls.length) go(k, cx);
      }
      swipes.set(key, sw);
    })
    .child(stageView(call, { ...ctx.stageCtx(scope, session, agent, call), compact: true }, t))
    .child(h_flex().w_full().justify_end().child(button(`${key}-open`, "도구 호출에서 열기", (_e, cx) => ctx.openCall(scope, call.id, cx), t, { iconName: "arrow-right", quiet: true }))));
}

function convoTurn(prompt, live, ctx, t) {
  const { session, agent, scope } = ctx;
  const turn = turnDetail(session, prompt.n);
  const items = [...turn.replies.map((r) => ({ ts: r.ts, r })), ...turn.calls.map((c) => ({ ts: c.ts, c }))].sort((x, y) => x.ts - y.ts);
  const bubble = (child) => div().w_full().max_w(BUBBLE_MAX).px(14).py(10).rounded(16).bg(CHAT.theirs).text_color(CHAT.theirsText).child(child);
  const minute = (ts) => Math.floor((ts ?? 0) / 60000);
  const line = (body, ts) => h_flex().w_full().gap(6).items_end().child(v_flex().flex_1().min_w(0).max_w(BUBBLE_MAX).gap(4).child(body)).child(ts ? stamp(ts) : div().w(TIME_W).flex_none());
  const parts = [];
  let run = [];
  let seg = 0;
  const flush = (last) => {
    if (!run.length) return;
    parts.push(line(carousel(`${scope}|${prompt.n}|${seg++}`, run, live && last, ctx, t), null));
    run = [];
  };
  items.forEach((it, i) => {
    if (it.c) return void run.push(it.c);
    flush(false);
    const r = it.r;
    const next = items.slice(i + 1).find((x) => x.r);
    parts.push(line(v_flex().w_full().gap(4)
      .when(r.thoughts.length > 0, (e) => e.child(thinking(`ov-${scope}-${r.n}`, r.thoughts, ctx, t)))
      .child(bubble(aiText(`ov-${scope}-${r.n}`, r.text, ctx, t, undefined, budget(1200, 80)))), !next || minute(next.r.ts) !== minute(r.ts) ? r.ts : null));
  });
  flush(true);
  if (turn.trailing.length) parts.push(line(thinking(`ov-${scope}-end${prompt.n}`, turn.trailing, ctx, t), null));
  if (live && (agent.status === "working" || agent.status === "blocked")) parts.push(line(bubble(div().text_size(13).text_color(CHAT.name).child(agent.status === "blocked" ? "답을 기다리고 있어요" : "아직 답하는 중이에요…")), null));
  const quiet = prompt.kind === "notice" || prompt.kind === "answer";
  const text = quiet ? prompt.display || prompt.text : prompt.text;
  const mine = quiet
    ? h_flex().w_full().justify_center().child(div().max_w(520).truncate().px(10).h(22).rounded(11).bg("#141416").text_size(11).text_color(TIME).flex().items_center()
      .child(`${clock12(prompt.ts)} · ${String(text ?? "").split("\n")[0].slice(0, 90)}`))
    : h_flex().w_full().gap(8).items_start().justify_end()
      .child(h_flex().flex_1().min_w(0).gap(6).items_end().justify_end()
        .child(stamp(prompt.ts, `#${prompt.n}`).items_end())
        .child(v_flex().min_w(0).gap(8).items_end()
          .when(prompt.images > 0, (e) => e.child(promptImages({ prompt, session, address: scope, agent }, ctx, t)))
          .when(Boolean(String(text ?? "").trim()) || !prompt.images, (e) => e.child(div().min_w(0).max_w(BUBBLE_MAX).px(14).py(10).rounded(16).bg(CHAT.mine).child(mineText(text, 40))))))
      .child(meAvatar(ctx));
  return v_flex().w_full().gap(16).child(mine)
    .when(parts.length > 0, (e) => e.child(h_flex().w_full().gap(8).items_start().child(agentAvatar(agent, t)).child(v_flex().flex_1().min_w(0).gap(8).children(parts))));
}

function convoCard(ctx, t) {
  const { session, scope, agent } = ctx;
  const all = session.prompts;
  const shown = ctx.ui(`ov-turns:${scope}`, OV_TURNS);
  const list = all.slice(-shown);
  const older = all.length - list.length;
  const rows = [];
  let day = null;
  list.forEach((p, i) => {
    if (p.ts && dayOf(p.ts) !== day) {
      day = dayOf(p.ts);
      rows.push(dayLine(p.ts));
    }
    rows.push(convoTurn(p, i === list.length - 1, ctx, t));
  });
  return card(t).p(14).gap(12)
    .child(h_flex().w_full().gap(8).items_center()
      .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child("대화"))
      .child(agent.sub ? subGlyph(agent, t) : statusGlyph(agent.status, t, true))
      .child(button("ov-chat", "전체 대화", (_e, cx) => {
        ctx.openChat(scope, all[all.length - 1]?.n ?? 1, cx);
        ctx.pickLens("prompts", cx);
      }, t, { iconName: "message" })))
    .child(v_flex().w_full().gap(16).p(16).rounded(14).bg(CHAT.ground)
      .when(older > 0, (e) => e.child(h_flex().w_full().justify_center()
        .child(button("ov-older", `이전 대화 ${fmtInt(older)}개 중 ${Math.min(5, older)}개 더 보기`, (_e, cx) => ctx.setUi(`ov-turns:${scope}`, shown + 5, cx), t, { iconName: "message" }))))
      .children(rows));
}

// ---------- all agents ----------

function attention(ctx, list, t) {
  const blocked = list.filter((a) => a.status === "blocked");
  if (!blocked.length) return null;
  return v_flex().w_full().p(14).gap(8).rounded(10).bg(alpha(t.blocked, 0.07)).border(1).border_color(alpha(t.blocked, 0.3))
    .child(h_flex().gap(8).items_center().child(icon("alert", 14, t.blocked)).child(div().text_size(13).font_semibold().text_color(t.foreground).child(`${blocked.length}개 에이전트가 답을 기다려요`)))
    .children(blocked.map((a) => {
      const s = ctx.store.get(a.address);
      const open = s ? [...s.calls].reverse().find((c) => !c.result) : null;
      return h_flex().id(`att-${a.address}`).w_full().gap(10).items_center().px(10).py(8).rounded(8).cursor_pointer().bg(t.background).hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => ctx.pickScope(a.address, cx))
        .child(programIcon(a.program, 18, t))
        .child(div().flex_none().text_size(12.5).font_semibold().text_color(t.foreground).child(a.title))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(open ? `${toolTitle(open)} ${toolTarget(open)}` : `${a.space_name} › ${a.tab_name}`))
        .child(icon("chevron-right", 13, t.dim));
    }));
}

function fleetRow(a, ctx, t) {
  const s = ctx.store.get(a.address);
  const d = ctx.store.derived(s);
  const term = ctx.terms?.[a.address];
  const last = d?.calls[d.calls.length - 1];
  const usage = d?.usage;
  const activity = a.status === "working" && term?.report?.msg ? term.report.msg : last ? `${toolTitle(last)} ${toolTarget(last)}` : s?.note ? "기록 없음" : "—";
  const cell = (w, child) => div().w(w).flex_none().child(child);
  return h_flex().id(`fl-${a.address}`).w_full().h(48).px(12).gap(12).items_center().border_t(1).border_color(t.border).cursor_pointer().hover((st) => st.bg(t.hover))
    .on_click((_e, cx) => ctx.pickScope(a.address, cx))
    .child(programIcon(a.program, 22, t))
    .child(v_flex().w(220).flex_none().min_w(0).gap(1)
      .child(div().truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(a.title))
      .child(div().truncate().text_size(11).text_color(t.dim).child(a.sub ? `↳ ${ctx.agents[a.parent]?.title ?? a.parent}의 하위 에이전트` : `${a.space_name} › ${a.tab_name}`)))
    .child(cell(96, pill(STATUS_LABEL[a.status] ?? a.status, statusColor(a.status, t), t)))
    .child(div().flex_1().min_w(0).truncate().text_size(12).font_family(t.mono).text_color(a.status === "working" ? t.working : t.muted).child(activity))
    .child(cell(70, div().text_right().text_size(12).text_color(t.muted).child(d ? fmtInt(d.calls.length) : "")))
    .child(cell(70, div().text_right().text_size(12).text_color(t.muted).child(usage ? fmtK(usage.in + usage.out + usage.cr + usage.cw) : "")))
    .child(cell(70, div().text_right().text_size(12).text_color(t.muted).child(d ? String(d.files.length) : "")))
    .child(cell(70, div().text_right().text_size(11).text_color(t.dim).child(relTime(term?.status_ms))));
}

function fleetOverview(ctx, t) {
  const list = Object.values(ctx.agents).sort((x, y) => (STATUS_RANK[y.status] ?? 0) - (STATUS_RANK[x.status] ?? 0));
  const head = (w, text, right = true) => div().w(w).flex_none().when(right, (e) => e.text_right()).text_size(11).text_color(t.dim).child(text);
  return scrollArea("fleet-scroll", v_flex().p(18).gap(16)
    .child(attention(ctx, list, t) ?? div())
    .child(card(t).overflow_hidden()
      .child(h_flex().w_full().h(34).px(12).gap(12).items_center()
        .child(div().w(22).flex_none()).child(head(220, "에이전트", false)).child(head(96, "상태", false))
        .child(div().flex_1().text_size(11).text_color(t.dim).child("지금 / 마지막 호출"))
        .child(head(70, "호출")).child(head(70, "토큰")).child(head(70, "파일")).child(head(70, "변화")))
      .children(list.map((a) => fleetRow(a, ctx, t)))));
}

export function overviewLens(ctx, t) {
  return ctx.scope === "all" ? fleetOverview(ctx, t) : agentOverview(ctx, t);
}
