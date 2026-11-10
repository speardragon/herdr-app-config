// 순서 계산: 최근 사용 순서, space별 묶음, 선택 이동, 보이는 구간.
// herdr를 import하지 않는 순수 함수만 둔다(값을 고치지 않고 새 값을 돌려준다).

export const HEADER_HEIGHT = 26;
export const ROW_HEIGHT = 34;
export const LINE_GAP = 1;

/** address를 맨 앞에 둔 새 최근 목록. 사라진 에이전트(live에 없는 것)는 걸러낸다. */
export function pushRecent(recent, address, live) {
  const kept = (Array.isArray(recent) ? recent : []).filter((x) => x !== address && live.has(x));
  return address && live.has(address) ? [address, ...kept] : kept;
}

export function sameList(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
}

/** 최근에 쓴 순서. 한 번도 쓰지 않은 에이전트는 뒤에, Herdr의 원래 순서대로. */
export function byRecent(agents, recent) {
  const rank = (a) => {
    const i = recent.indexOf(a.address);
    return i < 0 ? recent.length : i;
  };
  return agents
    .map((a, i) => ({ a, i }))
    .sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i)
    .map((x) => x.a);
}

/** 순서를 유지한 채 space별로 묶는다. space 순서는 그 space가 처음 나온 순서. */
export function groupBySpace(agents, spaceOf) {
  return agents.reduce((groups, a) => {
    const space = spaceOf(a);
    return groups.some((g) => g.space === space)
      ? groups.map((g) => (g.space === space ? { ...g, agents: [...g.agents, a] } : g))
      : [...groups, { space, agents: [a] }];
  }, []);
}

/** 열 때 선택할 에이전트: 직전에 있던 것. 지금 에이전트 안이 아니면 가장 최근 것. */
export function initialSelection(mru, current) {
  if (!mru.length) return null;
  const at = current && mru[0] === current && mru.length > 1 ? 1 : 0;
  return mru[at];
}

/** 화면에 그릴 줄: space 헤더와 그 아래 에이전트 행. */
export function buildLines(groups) {
  return groups.flatMap((g) => [
    { kind: "header", space: g.space, count: g.agents.length, height: HEADER_HEIGHT },
    ...g.agents.map((agent) => ({ kind: "row", agent, height: ROW_HEIGHT })),
  ]);
}

/** 보이는 순서에서 by만큼 옮긴 address(끝에서 처음으로 돈다). */
export function step(addresses, current, by) {
  const n = addresses.length;
  if (!n) return null;
  const i = addresses.indexOf(current);
  return i < 0 ? addresses[0] : addresses[(((i + by) % n) + n) % n];
}

const span = (lines, from, to) =>
  lines.slice(from, to + 1).reduce((sum, l) => sum + l.height + LINE_GAP, 0);

/** 선택한 줄이 들어오도록 maxHeight 안에 그릴 줄의 구간 [start, end). */
export function visibleRange(lines, selected, maxHeight) {
  if (!lines.length) return { start: 0, end: 0 };
  const sel = Math.max(0, Math.min(selected, lines.length - 1));
  let start = 0;
  while (start < sel && span(lines, start, sel) > maxHeight) start += 1;
  let end = sel + 1;
  while (end < lines.length && span(lines, start, end) <= maxHeight) end += 1;
  return { start, end };
}

/**
 * Ctrl/Cmd를 누르고 있는지(was: true/false, 아직 모르면 null)와 새 modifier 상태로
 * 다음 상태와 전환 여부를 정한다. 키로 열었다면 눌린 채 시작하므로, 모르는 상태에서
 * Ctrl과 Cmd가 모두 떼어져 있으면 뗀 것으로 본다(Shift를 아직 누르고 있어도).
 */
export function modifierStep(was, modifiers) {
  const held = Boolean(modifiers?.control || modifiers?.platform);
  return { held, commit: !held && was !== false };
}
