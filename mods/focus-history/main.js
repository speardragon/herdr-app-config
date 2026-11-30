// Focus History: 터미널 포커스 이동을 기억했다가 마우스 뒤로/앞으로(옆) 버튼으로 오간다.
// - 하단바의 1px 블록 — 보이는 것은 없지만 그려져 있어야 창 전체 마우스 리스너가 붙는다.
// - 1px 블록 밖의 누름 = 창 어디서든의 누름 — on_mouse_down_out으로 옆 버튼을 받는다.
//   on_window_mouse_up은 back/forward를 전달하지 않음 (0.1.18 실측).
// - focused()는 Live — 포커스가 바뀌면 render가 다시 돌아 거기서 기록한다.

import { View, div } from "gpui-kit";
import { agents, focused, run, setShared, shared, terminals } from "herdr";
import { empty, move, visit } from "./history.js";

const KEY = "focus-history"; // shared.json에 남음 — 현재 기록 확인용
const JUMP_MS = 1500; // 이동이 실패해도 기록이 멈추지 않게 — 이 시간 지나면 jumping 해제

export default class FocusHistory extends View {
  init() {
    this.h = shared(KEY) ?? empty(); // 핫 리로드·재시작 후에도 이어감
    this.jumping = null; // 내가 옮긴 포커스는 다시 기록하지 않음
  }

  record() {
    const t = focused()?.terminal ?? null;
    if (!t) return;
    if (this.jumping && Date.now() - this.jumping.at > JUMP_MS) this.jumping = null;
    if (this.jumping) {
      if (t === this.jumping.target) this.jumping = null;
      return;
    }
    const next = visit(this.h, t);
    if (next !== this.h) {
      this.h = next;
      setShared(KEY, this.h);
    }
  }

  go(step) {
    const live = new Set(terminals().filter((t) => t.state === "live").map((t) => t.address));
    const { h, target } = move(this.h, step, (t) => live.has(t));
    if (!target) return;
    this.h = h;
    setShared(KEY, this.h);
    this.jumping = { target, at: Date.now() };
    // agent.focus는 다른 space의 에이전트도 보여줌, 일반 터미널은 pane.focus
    const isAgent = agents().some((a) => a.address === target);
    run(isAgent ? "agent.focus" : "pane.focus", { terminal: target });
  }

  render() {
    this.record();
    return div()
      .id("focus-history")
      .size_full()
      .on_mouse_down_out((e) => {
        if (e.button === "back") this.go(-1);
        else if (e.button === "forward") this.go(+1);
      });
  }
}
