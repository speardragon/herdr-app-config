// 스냅샷 갱신과 복원 대상 판단 — herdr를 import하지 않아 node로 테스트할 수 있다.
//
// 복원 기준은 셸 pid 변화다. herdr-core가 터미널을 잃으면(코어 재시작·재부팅) 같은 주소에
// 새 셸을 띄우므로 pid가 바뀐다. pid가 그대로인데 에이전트가 없으면 사용자가 직접 끈 것이라
// 스냅샷에서 지운다(되살리지 않는다).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "csh", "nu"]);

export function isShell(path) {
  const base = String(path ?? "").split("/").pop().replace(/^-/, "");
  return SHELLS.has(base);
}

export function isSessionId(value) {
  return typeof value === "string" && UUID.test(value);
}

// 셸이 프롬프트에서 기다리는 중 — 앞에 돌고 있는 프로그램이 없다.
export function atPrompt(term) {
  return term?.state === "live" && isShell(term.argv?.[0]) && term.foreground?.pid === term.pid;
}

// 셸 안에서는 작은따옴표로 감싸야 공백·특수문자가 든 경로도 그대로 들어간다.
export function shellQuote(text) {
  return `'${String(text).replace(/'/g, `'\\''`)}'`;
}

export function resumeCommand(entry, hasLog) {
  const run = hasLog ? `claude --resume ${entry.sessionId}` : "claude";
  return `cd ${shellQuote(entry.cwd)} && ${run}`;
}

// snapshot: { [address]: { sessionId, cwd, shellPid, where, seenAt } }
// live: 지금 Claude가 도는 터미널 { address, sessionId, cwd, shellPid, where }
// terms: 스냅샷에 있는 주소의 hc get 결과 { [address]: term | null }
// 반환: { snapshot: 새 스냅샷, revive: 되살릴 항목 목록 }
export function plan(snapshot, live, terms, now) {
  const next = {};
  const running = new Set(live.map((a) => a.sessionId));
  for (const a of live) next[a.address] = { sessionId: a.sessionId, cwd: a.cwd, shellPid: a.shellPid, where: a.where, seenAt: now };

  const revive = [];
  for (const [address, entry] of Object.entries(snapshot ?? {})) {
    if (next[address]) continue;
    const term = terms[address];
    if (!term || term.state !== "live") continue; // 터미널을 닫았다 — 잊는다
    if (term.pid === entry.shellPid) continue; // 같은 셸에서 에이전트만 끝났다 — 사용자가 끈 것
    if (!isSessionId(entry.sessionId) || running.has(entry.sessionId)) continue;
    if (!atPrompt(term)) {
      next[address] = entry; // 새 셸이 아직 다른 일을 하는 중 — 다음 스캔에서 다시 본다
      continue;
    }
    revive.push({ address, ...entry });
    running.add(entry.sessionId);
    // 보낸 뒤로는 새 셸 기준 — Claude가 안 뜨고 셸만 남으면 다음 스캔에서 지워진다.
    next[address] = { ...entry, shellPid: term.pid, revivedAt: now };
  }
  return { snapshot: next, revive };
}
