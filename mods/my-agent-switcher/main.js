// 에이전트 전환기: 지금 보이는 space와 같은 머신의 에이전트를 space별로 묶어 보여준다.
// space는 최근에 쓴 순서, 그 안의 에이전트도 최근에 쓴 순서다. 열리면 직전에
// 있던 에이전트가 선택돼 있다. Ctrl을 누른 채 Tab / Shift+Tab으로 옮기고
// (keys.json의 "mod:my-agent-switcher"), Ctrl(또는 Cmd)에서 손을 떼면 전환한다.
// Enter와 클릭도 전환, Esc는 닫기. 최근 순서는 shared "my-agent-switcher.recent".

import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { agents, run, props, closeOverlay, theme, nextCommand } from "herdr";
import { byRecent, groupBySpace, initialSelection, buildLines, step, visibleRange, modifierStep, LINE_GAP } from "./order.js";
import { spaceOfAgent, spaceKey, spaceLabel, spaceColor, spaceLogo, spaceInitial, nameOfAgent, currentAgent, remember, hereAgents } from "./world.js";
import { spaceHeader, agentRow } from "./rows.js";

const PADDING = 6;
const DEFAULT_HEIGHT = 420;

export default class AgentSwitcher extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();

    const current = currentAgent();
    const recent = remember(current);
    const mru = byRecent(hereAgents(), recent);
    const order = groupBySpace(mru, spaceKey).flatMap((g) => g.agents.map((a) => a.address));
    // held: Ctrl/Cmd를 누르고 있는지. null은 아직 모름(키로 열었다면 눌린 상태).
    this.state = {
      order,
      selected: initialSelection(mru.map((a) => a.address), current),
      held: null,
      done: false,
      height: DEFAULT_HEIGHT,
    };

    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") this.handle.focus();
        else if (command === "next" || command === "prev") {
          this.move(command === "next" ? 1 : -1);
          cx.notify();
        }
      }
    });
  }

  patch(patch) {
    this.state = { ...this.state, ...patch };
  }

  /** 열 때 정한 순서 중 지금도 살아 있는 에이전트(상태는 최신 값). */
  liveAgents() {
    const byAddress = new Map(agents().map((a) => [a.address, a]));
    return this.state.order.map((address) => byAddress.get(address)).filter(Boolean);
  }

  move(by) {
    const addresses = this.liveAgents().map((a) => a.address);
    this.patch({ selected: step(addresses, this.state.selected, by) });
  }

  closeSelf() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  dismiss() {
    if (this.state.done) return;
    this.patch({ done: true });
    this.closeSelf();
  }

  go(address = this.state.selected) {
    if (this.state.done) return;
    this.patch({ done: true });
    const agent = agents().find((a) => a.address === address);
    this.closeSelf();
    if (!agent) return;
    const space = spaceOfAgent(agent);
    if (space && !space.active) run("space.select", { id: space.id });
    run("agent.focus", { terminal: agent.address });
    remember(agent.address);
  }

  /** Ctrl/Cmd에서 손을 떼면 전환한다. */
  onModifiers(modifiers) {
    const { held, commit } = modifierStep(this.state.held, modifiers);
    this.patch({ held });
    if (commit) this.go();
  }

  onKey(event, cx) {
    const { shift, control, platform } = event.modifiers ?? {};
    const plain = !control && !platform;
    if (plain && this.state.held === null) this.patch({ held: false });
    if (event.key === "enter") this.go();
    else if (event.key === "escape") this.dismiss();
    else if (event.key === "down" || (event.key === "tab" && plain && !shift)) this.move(1);
    else if (event.key === "up" || (event.key === "tab" && plain && shift)) this.move(-1);
    else return;
    cx.notify();
  }

  render(_cx) {
    const t = theme();
    const live = this.liveAgents();
    const selected = live.some((a) => a.address === this.state.selected) ? this.state.selected : (live[0]?.address ?? null);
    const lines = buildLines(groupBySpace(live, spaceKey));
    const at = lines.findIndex((l) => l.kind === "row" && l.agent.address === selected);
    const { start, end } = visibleRange(lines, at, this.state.height - PADDING * 2);

    return v_flex().id("my-agent-switcher").track_focus(this.handle).size_full().p(PADDING).gap(LINE_GAP)
      .bg(t.popover).text_size(13).overflow_hidden()
      .on_size_change((size, cx) => {
        if (size.height === this.state.height) return;
        this.patch({ height: size.height });
        cx.notify();
      })
      .on_modifiers_changed((event) => this.onModifiers(event.modifiers))
      .on_key_down((event, cx) => this.onKey(event, cx))
      .when(!live.length, (el) => el.child(div().p(10).text_color(t.muted).child("실행 중인 에이전트가 없습니다")))
      .children(lines.slice(start, end).map((line) => {
        if (line.kind === "header") {
          const first = lines.find((l) => l.kind === "row" && spaceKey(l.agent) === line.space)?.agent;
          return spaceHeader({
            id: line.space,
            label: first ? spaceLabel(first) : "",
            color: spaceColor(line.space, t),
            logo: spaceLogo(line.space),
            initial: first ? spaceInitial(first) : "?",
            count: line.count,
          }, t);
        }
        const agent = line.agent;
        return agentRow({
          agent,
          name: nameOfAgent(agent),
          selected: agent.address === selected,
          onPick: () => this.go(agent.address),
        }, t);
      }));
  }
}
