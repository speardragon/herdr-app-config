// Herdr의 현재 상태를 읽는 부분: space 찾기, 이름, 색, 최근 목록 저장.

import { agents, spaces, panes, focused, shared, setShared } from "herdr";
import { agentName } from "./agent-name.js";
import { pushRecent, sameList } from "./order.js";

export const RECENT_KEY = "my-agent-switcher.recent";
const SPACE_COLORS_KEY = "space.colors";
const SPACE_LOGOS_KEY = "space.logos";
const DEFAULT_SPACE_COLOR = "ansi6";
// 사이드바(ray-sidebar)가 로고 바탕에 쓰는 색과 같은 값.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

export function spaceOfAgent(agent) {
  const all = spaces();
  return all.find((s) => s.id === agent.space) ?? all.find((s) => (s.tabs ?? []).some((t) => t.id === agent.tab)) ?? null;
}

/** 묶음의 키: space id. space를 못 찾으면 에이전트가 알려준 값. */
export function spaceKey(agent) {
  return spaceOfAgent(agent)?.id ?? agent.space ?? "";
}

/** 헤더에 쓰는 이름. 다른 머신이면 " · 머신"을 덧붙인다. */
export function spaceLabel(agent) {
  const space = spaceOfAgent(agent);
  const name = space?.name || agent.space_name || "";
  return space?.machine ? `${name} · ${space.machine}` : name;
}

/** space 색(사이드바가 shared "space.colors"에 둔 값). 읽기만 한다. */
export function spaceColor(spaceId, t) {
  const picked = (shared(SPACE_COLORS_KEY) ?? {})[spaceId] ?? DEFAULT_SPACE_COLOR;
  return picked.startsWith("#") ? picked : (MARK[picked] ?? t[picked] ?? t.accent);
}

/** space 로고(사이드바가 shared "space.logos"에 둔 값): { emoji } | { image } | null. 읽기만 한다. */
export function spaceLogo(spaceId) {
  const logo = (shared(SPACE_LOGOS_KEY) ?? {})[spaceId];
  if (typeof logo?.image === "string" && logo.image) return { image: logo.image };
  if (typeof logo?.emoji === "string" && logo.emoji) return { emoji: logo.emoji };
  return null;
}

/** 로고가 없을 때 쓰는 글자: space 이름의 첫 글자. */
export function spaceInitial(agent) {
  const name = spaceOfAgent(agent)?.name || agent.space_name || "";
  return [...name.trim()][0]?.toUpperCase() ?? "?";
}

export function nameOfAgent(agent) {
  const pane = panes().find((p) => p.terminal === agent.address);
  const tabId = pane?.tab ?? agent.tab;
  const tab = (spaceOfAgent(agent)?.tabs ?? []).find((x) => x.id === tabId);
  return agentName(agent, tab, pane?.cwd);
}

/** 지금 보이는 space의 머신(이 컴퓨터면 null). */
export function currentMachine() {
  const id = focused()?.space;
  const space = spaces().find((s) => s.id === id) ?? spaces().find((s) => s.active);
  return space?.machine ?? null;
}

/** 지금 머신의 에이전트만. */
export function hereAgents() {
  const machine = currentMachine();
  return agents().filter((a) => (spaceOfAgent(a)?.machine ?? null) === machine);
}

/** 지금 들어가 있는 에이전트의 address, 없으면 null. */
export function currentAgent() {
  const all = agents();
  const terminal = focused()?.terminal;
  return (all.find((a) => a.focused) ?? all.find((a) => a.address === terminal))?.address ?? null;
}

export function readRecent() {
  const value = shared(RECENT_KEY);
  return Array.isArray(value) ? value.filter((x) => typeof x === "string") : [];
}

/** address를 최근 목록 맨 앞에 기록하고 새 목록을 돌려준다. 바뀐 게 없으면 쓰지 않는다. */
export function remember(address) {
  const before = readRecent();
  const live = new Set(agents().map((a) => a.address));
  const after = pushRecent(before, address, live);
  if (!sameList(before, after)) setShared(RECENT_KEY, after);
  return after;
}
