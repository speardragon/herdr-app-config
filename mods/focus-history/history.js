// 브라우저식 포커스 히스토리 — 뒤로 간 상태에서 새로 이동하면 앞쪽 기록은 버림.

export const MAX = 50;

/** @returns {{list: string[], index: number}} */
export const empty = () => ({ list: [], index: -1 });

export function visit(h, terminal) {
  if (!terminal || h.list[h.index] === terminal) return h;
  const list = [...h.list.slice(0, h.index + 1), terminal].slice(-MAX);
  return { list, index: list.length - 1 };
}

/**
 * step: -1 뒤로, +1 앞으로. alive(t)가 false인 칸은 건너뜀.
 * @returns {{h: object, target: string | null}} target이 null이면 갈 곳 없음 (h 그대로)
 */
export function move(h, step, alive) {
  for (let i = h.index + step; i >= 0 && i < h.list.length; i += step) {
    if (alive(h.list[i])) return { h: { ...h, index: i }, target: h.list[i] };
  }
  return { h, target: null };
}
