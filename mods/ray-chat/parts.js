// Small pieces the list and the conversation both draw.

import { div, svg, image } from "gpui-kit";
import { TINTS } from "./model.js";
import { tr } from "./i18n/i18n.js";

const pad = (n) => String(n).padStart(2, "0");

// "2:03 PM" (Korean: "오후 2:03").
export function clock(ms) {
  const d = new Date(ms);
  return tr("{time} {half}", { time: `${d.getHours() % 12 || 12}:${pad(d.getMinutes())}`, half: tr(d.getHours() < 12 ? "AM" : "PM") });
}

// "Today", "Yesterday" or "11/10".
export function day(ms) {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return tr("Today");
  if (d.toDateString() === yesterday.toDateString()) return tr("Yesterday");
  return tr("{month}/{day}", { month: d.getMonth() + 1, day: d.getDate() });
}

// In a list: the time today, else the day.
export const brief = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? clock(ms) : day(ms));

// Agents often run the same program, so their logo alone doesn't tell them
// apart: each has a background color of its own (`tint`, given by the watcher
// so that no two agents of a conversation share one while there are colors left).
export function tintOf(who) {
  if (who?.tint) return who.tint;
  const key = who?.key ?? who?.label ?? "";
  let hash = 7;
  for (const c of key) hash = (hash * 31 + c.codePointAt(0)) % 1000003;
  return TINTS[hash % TINTS.length];
}

// A sender's square picture: its program's logo on its own color, "Me" for the person.
export function avatar(t, who, size) {
  const box = div().size(size).flex_none().flex().items_center().justify_center().rounded(Math.round(size * 0.22));
  if (who?.you) return box.bg(`${t.accent}33`).text_size(Math.round(size * 0.42)).font_bold().text_color(t.accent).child(tr("Me"));
  const icon = who?.program?.icon;
  const inner = Math.round(size * 0.62);
  const tint = tintOf(who);
  if (!icon) return box.bg(`${tint}66`).text_size(Math.round(size * 0.46)).font_bold().text_color(t.foreground).child([...(who?.label ?? "?")][0]?.toUpperCase() ?? "?");
  return box.bg(`${tint}66`).child(who.program.tint ? svg(icon).size(inner).flex_none().text_color(t.foreground) : image(icon).w(inner).h(inner).flex_none());
}

// A live agent's state as a dot: working, needs someone, finished, idle; gone: none.
export function stateDot(t, status) {
  if (!status) return div().size(7).flex_none();
  const color = status === "working" ? t.working : status === "blocked" || status === "error" ? t.blocked : status === "done" ? t.done : t.dim;
  return div().size(7).flex_none().rounded(4).when(status === "idle", (el) => el.border(1.5).border_color(color)).when(status !== "idle", (el) => el.bg(color));
}

export const nameOf = (who) => (who?.you ? tr("You") : who?.label ?? "hc");

// What an event says, for a line between messages.
export function eventText(item, agent) {
  const name = agent?.label ?? "";
  const key = { started: "{name} started", done: "{name} finished its turn", blocked: "{name} needs you", error: "{name} hit an error", exited: "{name} ended" }[item.what];
  return key ? tr(key, { name }) : name;
}
