// Agent Revive: herdr-core가 터미널을 잃고 같은 주소에 새 셸을 띄우면(코어 재시작·재부팅)
// 그 자리에 있던 Claude Code 세션을 `claude --resume`으로 되살린다.
// 화면에 그리는 것은 없다 — 레이아웃 상태바에 1px 블록으로 올려 두어야 돈다.
// 스냅샷: ~/.config/herdr-app/agent-revive/snapshot.json (mods/ 밖 — 쓸 때마다 핫 리로드되지 않게)

import { View, div } from "gpui-kit";
import { appHome, checking, exec, hc, home, notify, readTextFile, writeTextFile } from "herdr";
import { plan, resumeCommand, isSessionId } from "./plan.js";

const SCAN_MS = 20_000;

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

export default class AgentRevive extends View {
  init(_props, cx) {
    if (checking()) return;
    this.dir = `${appHome()}/agent-revive`;
    this.file = `${this.dir}/snapshot.json`;
    this.saved = undefined; // 파일에 마지막으로 쓴/읽은 내용 — writeTextFile의 expected
    this.busy = false;
    cx.timer.every(SCAN_MS, (cx) => this.tick(cx));
    this.tick(cx);
  }

  tick(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async () => {
      try {
        await this.scan();
      } catch (error) {
        console.log(`agent-revive: ${error?.message ?? error}`);
      } finally {
        this.busy = false;
      }
    });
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

  async save(snapshot) {
    const text = `${JSON.stringify(snapshot, null, 2)}\n`;
    if (text === this.saved) return;
    try {
      await writeTextFile(this.file, text, this.saved ?? null);
    } catch {
      // 다른 창이 먼저 썼다 — 다시 읽고 다음 스캔에서 맞춘다
      this.saved = undefined;
      return;
    }
    this.saved = text;
  }

  async scan() {
    const snapshot = await this.load();
    const list = (await hcJson(["ls"])).terminals ?? [];
    const local = list.filter((t) => t.state === "live" && !t.address.includes("/"));

    const live = [];
    for (const t of local.filter((t) => t.agent === "claude-code")) {
      const term = await getTerm(t.address);
      const pid = term?.foreground?.pid;
      if (!Number.isInteger(pid)) continue;
      const s = await claudeSession(pid);
      if (s) live.push({ address: t.address, ...s, shellPid: term.pid, where: t.where ?? "" });
    }

    const terms = {};
    for (const address of Object.keys(snapshot)) {
      if (!live.some((a) => a.address === address)) terms[address] = await getTerm(address);
    }

    const result = plan(snapshot, live, terms, Date.now());
    // 보내기 전에 저장 — 보내는 도중 리로드돼도 같은 명령을 두 번 보내지 않게
    await this.save(result.snapshot);

    const done = [];
    for (const entry of result.revive) {
      const cmd = resumeCommand(entry, await hasLog(entry.sessionId));
      const r = await hc(["send", entry.address, cmd]);
      done.push(`${entry.address} ${entry.where}${r.code === 0 ? "" : " (실패)"}`);
    }
    if (done.length > 0) {
      notify({ title: `에이전트 ${done.length}개 복원`, body: done.join("\n"), level: "info", timeout: 8000 });
    }
  }

  render() {
    return div().size_full();
  }
}
