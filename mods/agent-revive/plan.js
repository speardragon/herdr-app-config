// 스냅샷 갱신과 복원 후보 판단 — herdr를 import하지 않아 node로 테스트할 수 있다.
//
// 후보 기준은 셸 pid 변화다. herdr-core가 터미널을 잃으면(코어 재시작·재부팅) 같은 주소에
// 새 셸을 띄우므로 pid가 바뀐다. pid가 그대로인데 에이전트가 없으면 사용자가 직접 끈 것이라
// 스냅샷에서 지운다.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "csh", "nu"]);

export function isShell(path) {
  const base = String(path ?? "").split("/").pop().replace(/^-/, "");
  return SHELLS.has(base);
}

export function isSessionId(value) {
  return typeof value === "string" && UUID.test(value);
}

// flock.role=bot/worker 터미널은 되살릴 대상이 아니다 — hc ls --json에는 라벨이 없어
// scan()이 따로 조회한 주소 목록으로 걸러낸다.
export function withoutFlock(list, flockAddresses) {
  const flock = new Set(flockAddresses);
  return (Array.isArray(list) ? list : []).filter((t) => !flock.has(t.address));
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
// 반환: { snapshot, candidates } — 후보는 스냅샷에 그대로 두고, 고를 때(applyChoice) 바꾼다.
export function plan(snapshot, live, terms, now) {
  const next = {};
  const running = new Set(live.map((a) => a.sessionId));
  for (const a of live) next[a.address] = { sessionId: a.sessionId, cwd: a.cwd, shellPid: a.shellPid, where: a.where, seenAt: now };

  const candidates = [];
  for (const [address, entry] of Object.entries(snapshot ?? {})) {
    if (next[address]) continue;
    const term = terms[address];
    if (!term || term.state !== "live") continue; // 터미널을 닫았다 — 잊는다
    if (term.pid === entry.shellPid) continue; // 같은 셸에서 에이전트만 끝났다 — 사용자가 끈 것
    if (!isSessionId(entry.sessionId) || running.has(entry.sessionId)) continue;
    next[address] = entry;
    // 새 셸이 아직 다른 일을 하는 중이면 후보에서 빼고 다음 스캔에서 다시 본다
    if (!atPrompt(term)) continue;
    candidates.push({ address, ...entry, newShellPid: term.pid });
    running.add(entry.sessionId);
  }
  return { snapshot: next, candidates };
}

// 팝업에서 고른 결과 반영 — 고른 것은 새 셸 기준으로 바꾸고(다시 후보가 되지 않게), 나머지 후보는 잊는다.
export function applyChoice(snapshot, candidates, chosen, now) {
  const next = { ...snapshot };
  for (const c of candidates) {
    if (!chosen.has(c.address)) {
      delete next[c.address];
      continue;
    }
    const { newShellPid, address, ...entry } = c;
    next[address] = { ...entry, shellPid: newShellPid, revivedAt: now };
  }
  return next;
}
