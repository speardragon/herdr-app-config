// Agent Revive: herdr-core가 터미널을 잃고 같은 주소에 새 셸을 띄우면(코어 재시작·재부팅)
// 하단바에 "에이전트 N개 복원" 버튼을 띄우고, 누르면 고른 Claude Code 세션을 `claude --resume`으로 되살린다.
// - 상태바 블록(id "agent-revive")이 스캔하고 버튼을 그린다. 후보가 없으면 1px로 줄인다.
// - 팝업은 같은 mod의 오버레이 사본이다. 후보는 shared 상태로 넘긴다.
// 스냅샷: ~/.config/herdr-app/agent-revive/snapshot.json (mods/ 밖 — 쓸 때마다 핫 리로드되지 않게)

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  appHome, checking, closeOverlay, exec, hc, home, notify, openOverlay, props,
  readTextFile, run, setShared, shared, theme, writeTextFile,
} from "herdr";
import { applyChoice, atPrompt, isSessionId, plan, resumeCommand, withoutFlock } from "./plan.js";

const SCAN_MS = 20_000;
const KEY = "agent-revive.candidates";
const BLOCK_ID = "agent-revive"; // 레이아웃의 상태바 블록 id — 버튼 폭을 이 id로 바꾼다
const BUTTON_PX = 180;
const POPUP_W = 420;
const ROW_H = 44;
const MAX_ROWS = 7; // 넘치면 목록만 스크롤

async function hcJson(args) {
  const r = await hc([...args, "--json"]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `hc ${args[0]} failed`);
  return JSON.parse(r.stdout);
}

async function getTerm(address) {
  try {
    return await hcJson(["get", address]);
  } catch {
    return null;
  }
}

// flock.role=bot/worker 터미널 주소 — hc ls --json엔 라벨이 없어 따로 조회한다.
async function listFlockAddresses() {
  const bot = await hcJson(["ls", "--label", "flock.role=bot"]);
  const worker = await hcJson(["ls", "--label", "flock.role=worker"]);
  const addresses = [...(bot.terminals ?? []), ...(worker.terminals ?? [])].map((t) => t.address);
  return [...new Set(addresses)];
}

// ~/.claude/sessions/<pid>.json은 Claude가 도는 동안만 있다. procStart로 재사용된 pid의 낡은 기록을 거른다.
async function claudeSession(pid) {
  const text = await readTextFile(`${home()}/.claude/sessions/${pid}.json`);
  if (!text) return null;
  let rec;
  try {
    rec = JSON.parse(text);
  } catch {
    return null;
  }
  if (rec.pid !== pid || !isSessionId(rec.sessionId) || !rec.cwd) return null;
  const ps = await exec("env", ["LC_ALL=C", "TZ=UTC", "ps", "-o", "lstart=", "-p", String(pid)], { timeout: 5000 });
  if (ps.code !== 0 || ps.stdout.trim() !== rec.procStart) return null;
  return { sessionId: rec.sessionId, cwd: rec.cwd };
}

// 대화가 한 턴도 없던 세션은 로그 파일이 없어 --resume이 실패한다 — 그땐 새 claude.
async function hasLog(sessionId) {
  const r = await exec("sh", ["-c", `ls "$HOME"/.claude/projects/*/${sessionId}.jsonl`], { timeout: 5000 });
  return r.code === 0 && r.stdout.trim() !== "";
}

// 상태바 사본과 팝업 사본이 같은 파일을 쓴다 — writeTextFile의 expected로 서로 덮어쓰지 않게 한다.
class Store {
  constructor() {
    this.dir = `${appHome()}/agent-revive`;
    this.file = `${this.dir}/snapshot.json`;
    this.saved = undefined;
  }

  async load() {
    if (this.saved === undefined) {
      await exec("mkdir", ["-p", this.dir]);
      this.saved = await readTextFile(this.file);
    }
    try {
      return this.saved ? JSON.parse(this.saved) : {};
    } catch {
      return {};
    }
  }

  // 남이 먼저 썼으면 false — 다음에 다시 읽는다
  async save(snapshot) {
    const text = `${JSON.stringify(snapshot, null, 2)}\n`;
    if (text === this.saved) return true;
    try {
      await writeTextFile(this.file, text, this.saved ?? null);
    } catch {
      this.saved = undefined;
      return false;
    }
    this.saved = text;
    return true;
  }
}

const candidates = () => shared(KEY) ?? [];

export default class AgentRevive extends View {
  init(_props, cx) {
    this.popup = Boolean(props()?.overlay);
    if (this.popup) {
      this.chosen = new Set(candidates().map((c) => c.address));
      this.busy = false;
      this.error = null;
      this.handle = cx.focus_handle();
      this.handle.focus();
      return;
    }
    this.width = null;
    this.pressedAt = null;
    if (checking()) return;
    this.store = new Store();
    this.scanning = false;
    cx.timer.every(SCAN_MS, (cx) => this.tick(cx));
    this.tick(cx);
  }

  // ── 상태바: 스캔과 버튼 ──────────────────────────────────────────

  tick(cx) {
    if (this.scanning) return;
    this.scanning = true;
    cx.spawn(async () => {
      try {
        await this.scan();
      } catch (error) {
        console.log(`agent-revive: ${error?.message ?? error}`);
      } finally {
        this.scanning = false;
      }
    });
  }

  async scan() {
    const snapshot = await this.store.load();
    const list = (await hcJson(["ls"])).terminals ?? [];
    const flockAddresses = await listFlockAddresses();
    const local = withoutFlock(list.filter((t) => t.state === "live" && !t.address.includes("/")), flockAddresses);

    const live = [];
    for (const t of local.filter((t) => t.agent === "claude-code")) {
      const term = await getTerm(t.address);
      const pid = term?.foreground?.pid;
      if (!Number.isInteger(pid)) continue;
      const s = await claudeSession(pid);
      if (s) live.push({ address: t.address, ...s, shellPid: term.pid, where: t.where ?? "" });
    }

    // 스냅샷에 남아 있던 플록 주소는 hc get을 걸러 조회조차 안 한다 — plan()이 "닫힌 터미널"과
    // 같은 경로로 잊는다(아래 candidates에도 안 실림).
    const terms = {};
    for (const { address } of withoutFlock(Object.keys(snapshot).map((address) => ({ address })), flockAddresses)) {
      if (!live.some((a) => a.address === address)) terms[address] = await getTerm(address);
    }

    const result = plan(snapshot, live, terms, Date.now());
    // 팝업이 먼저 썼으면 이번 결과는 낡았다 — 버튼도 그대로 두고 다음 스캔에서 맞춘다
    if (!(await this.store.save(result.snapshot))) return;
    if (JSON.stringify(result.candidates) !== JSON.stringify(candidates())) setShared(KEY, result.candidates);
  }

  fit(n) {
    const px = n > 0 ? BUTTON_PX : 1;
    if (px === this.width) return;
    this.width = px;
    try {
      run("layout.resize", { id: BLOCK_ID, px });
    } catch (error) {
      console.log(`agent-revive: layout.resize ${BLOCK_ID}: ${error?.message ?? error}`);
    }
  }

  // 상태바가 창의 아래 끝이라 팝업은 누른 자리 위로 띄운다.
  open() {
    const height = 132 + Math.min(candidates().length, MAX_ROWS) * ROW_H;
    const p = this.pressedAt;
    openOverlay({
      mod: "agent-revive",
      kind: "popup",
      width: POPUP_W,
      height,
      ...(p ? { at: { x: Math.max(8, p.x - POPUP_W + 90), y: Math.max(8, p.y - height - 14) } } : {}),
      props: { view: "panel" },
    });
  }

  bar(t) {
    const n = candidates().length;
    this.fit(n);
    if (n === 0) return div().size_full();
    return h_flex()
      .id("agent-revive")
      .size_full()
      .px(10)
      .items_center()
      .justify_center()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip("herdr-core가 잃은 터미널의 Claude 세션을 다시 띄워요")
      .on_mouse_down("left", (e) => { this.pressedAt = e.position; })
      .on_click(() => this.open())
      .child(div().text_color(t.working).font_semibold().child(`↻ 에이전트 ${n}개 복원`));
  }

  // ── 팝업: 고르고 되살리기 ─────────────────────────────────────────

  toggle(address, cx) {
    if (this.chosen.has(address)) this.chosen.delete(address);
    else this.chosen.add(address);
    cx.notify();
  }

  async revive(cx) {
    if (this.busy) return;
    this.busy = true;
    this.error = null;
    cx.notify();
    const list = candidates();
    const store = new Store();
    const next = applyChoice(await store.load(), list, this.chosen, Date.now());
    // 보내기 전에 저장 — 다시 눌러도, 스캔이 돌아도 같은 명령을 두 번 보내지 않게
    if (!(await store.save(next))) {
      this.busy = false;
      this.error = "스냅샷이 방금 바뀌었어요. 다시 눌러 주세요.";
      cx.notify();
      return;
    }
    const done = [];
    for (const c of list.filter((c) => this.chosen.has(c.address))) {
      // 고르는 사이 그 셸에서 다른 걸 시작했으면 끼어들지 않는다
      const term = await getTerm(c.address);
      if (!atPrompt(term) || term.pid !== c.newShellPid) {
        done.push(`${c.address} 건너뜀 (셸이 바뀜)`);
        continue;
      }
      const r = await hc(["send", c.address, resumeCommand(c, await hasLog(c.sessionId))]);
      done.push(`${c.address} ${c.where}${r.code === 0 ? "" : " (실패)"}`);
    }
    setShared(KEY, []);
    if (done.length > 0) notify({ title: `에이전트 ${done.length}개 복원`, body: done.join("\n"), level: "info", timeout: 8000 });
    closeOverlay(props().overlay);
  }

  onKey(event, cx) {
    cx.stop_propagation();
    if (event.keystroke === "enter") cx.spawn(async (cx) => this.revive(cx));
    if (event.keystroke === "escape") closeOverlay(props().overlay);
  }

  row(t, c) {
    const on = this.chosen.has(c.address);
    return h_flex()
      .id(`row-${c.address}`)
      .h(ROW_H)
      .flex_none()
      .px(8)
      .gap(10)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.toggle(c.address, cx))
      .child(div().w(16).text_color(on ? t.accent : t.dim).child(on ? "☑" : "☐"))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .child(h_flex().gap(8)
            .child(div().text_color(t.foreground).font_semibold().child(c.address))
            .child(div().flex_1().truncate().text_color(on ? t.muted : t.dim).child(c.where || "")))
          .child(div().truncate().text_size(11).text_color(t.dim).child(`${c.cwd.replace(home(), "~")} · ${c.sessionId.slice(0, 8)}`)),
      );
  }

  button(t, id, label, primary, onClick) {
    return div()
      .id(id)
      .px(12)
      .py(5)
      .rounded(6)
      .cursor_pointer()
      .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground))
      .when(!primary, (el) => el.border(1).border_color(t.border).text_color(t.muted))
      .hover((s) => s.opacity(0.85))
      .on_click(onClick)
      .child(label);
  }

  panel(t) {
    const list = candidates();
    const n = list.filter((c) => this.chosen.has(c.address)).length;
    return v_flex()
      .id("agent-revive-panel")
      .track_focus(this.handle)
      .on_key_down((event, cx) => this.onKey(event, cx))
      .size_full()
      .min_h(0)
      .p(14)
      .gap(8)
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .child(div().text_size(14).font_semibold().text_color(t.foreground).child("에이전트 복원"))
      .child(div().text_size(12).text_color(t.dim).child("herdr-core가 잃은 터미널이에요. 체크를 해제한 항목은 목록에서 지워요."))
      .child(v_flex().id("rows").flex_none().h(Math.min(list.length, MAX_ROWS) * ROW_H).overflow_y_scrollbar().children(list.map((c) => this.row(t, c))))
      .when(Boolean(this.error), (el) => el.child(div().text_size(12).text_color(t.blocked).child(this.error)))
      .child(
        h_flex()
          .gap(8)
          .justify_end()
          .child(this.button(t, "close", "닫기 (Esc)", false, () => closeOverlay(props().overlay)))
          .child(this.button(t, "go", this.busy ? "복원 중…" : n > 0 ? `${n}개 복원 (Enter)` : "목록 지우기 (Enter)", true,
            (_e, cx) => cx.spawn(async (cx) => this.revive(cx)))),
      );
  }

  render() {
    const t = theme();
    return this.popup ? this.panel(t) : this.bar(t);
  }
}
