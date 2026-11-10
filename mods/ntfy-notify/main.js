// 에이전트가 나를 필요로 하면(blocked) 또는 끝나면(done) ntfy로 휴대폰에 알린다.
// 화면에는 아무것도 그리지 않는다. 레이아웃에 1px 블록으로 올려 두면 계속 돈다.
// 첫 스캔은 기준선만 기록하고 알리지 않는다(앱을 켤 때 알림이 쏟아지지 않게).

import { View, div } from "gpui-kit";
import { agents } from "herdr";
import { SERVER, TOPIC, NOTIFY_ON, CONFIRM_SCANS, SCAN_MS } from "./config.js";

const TITLES = {
  blocked: "에이전트가 당신을 기다립니다",
  done: "에이전트 작업이 끝났습니다",
};
const PRIORITY = { blocked: 4, done: 3 };
const TAGS = { blocked: "warning", done: "white_check_mark" };

function label(a) {
  const tab = a.tab_name && !/^(\d+|t[0-9a-z]+)$/.test(a.tab_name) ? a.tab_name : "";
  const who = tab || a.program?.name || a.address;
  return a.space_name ? `${who} · ${a.space_name}` : who;
}

async function publish(a) {
  const res = await fetch(SERVER, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      topic: TOPIC,
      title: TITLES[a.status],
      message: label(a),
      priority: PRIORITY[a.status],
      tags: [TAGS[a.status]],
    }),
  });
  if (!res.ok) throw new Error(`ntfy ${res.status}`);
}

export default class NtfyNotify extends View {
  init(_props, cx) {
    // 주소 → { status: 마지막으로 확정한 상태, seen: 후보 상태, count: 연속 관측 횟수 }
    this.state = new Map();
    this.baseline = true;
    cx.timer.every(SCAN_MS, (cx) => this.scan(cx));
    this.scan(cx);
  }

  scan(cx) {
    const live = agents();
    const next = new Map();
    const toSend = [];
    for (const a of live) {
      const prev = this.state.get(a.address) ?? { status: this.baseline ? a.status : "idle", seen: a.status, count: CONFIRM_SCANS };
      const count = prev.seen === a.status ? prev.count + 1 : 1;
      let status = prev.status;
      if (count >= CONFIRM_SCANS && status !== a.status) {
        status = a.status;
        if (!this.baseline && NOTIFY_ON.includes(a.status)) toSend.push(a);
      }
      next.set(a.address, { status, seen: a.status, count });
    }
    this.state = next;
    this.baseline = false;
    for (const a of toSend) {
      cx.spawn(async () => {
        try {
          await publish(a);
        } catch (error) {
          console.log("ntfy-notify: 전송 실패", String(error));
        }
      });
    }
  }

  render() {
    return div().size(0);
  }
}
