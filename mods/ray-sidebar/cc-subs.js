// Claude Code's own sub-agents (its Agent tool), read from the transcripts by
// bin/cc-subs.py: they run inside the agent's process, so herdr has no terminal
// for them. Shown under their agent like herdr's sub-agents.

import { appHome, exec, terminals, setShared } from "herdr";

const FAST_MS = 2000; // an agent working, or a sub-agent shown
const SLOW_MS = 20000;

// Live terminals running Claude Code: agents with a pane and herdr's sub-agents without one
const isClaude = (t) => t.state === "live" && (t.agent === "claude-code" || t.status?.app === "claude-code" || t.program?.key === "claude");
const working = (t) => t.status === "working" || t.status?.state === "working";

export class CcSubs {
  constructor() {
    this.by = new Map(); // agent address -> [{ id, name, kind, model, depth, status, started, ended }]
    this.busy = false;
    this.last = 0;
    this.raw = "";
  }

  of(address) {
    return this.by.get(address) ?? [];
  }

  tick(cx) {
    const all = terminals();
    const mine = all.filter(isClaude);
    const hot = mine.some(working) || [...this.by.values()].some((s) => s.length);
    if (this.busy || Date.now() - this.last < (hot ? FAST_MS : SLOW_MS)) return;
    if (!mine.length) {
      if (this.by.size) { this.by = new Map(); this.raw = ""; setShared("ray.cc.subs", {}); cx.notify(); }
      return;
    }
    this.busy = true;
    this.last = Date.now();
    // The process to look up is the terminal's foreground one (claude), not its shell
    const args = mine.map((t) => (t.foreground?.pid ? `${t.address}=${t.foreground.pid}` : t.address));
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python3", [`${appHome()}/mods/ray-sidebar/bin/cc-subs.py`, ...args], { timeout: 10000 });
        const out = (r.stdout ?? "").trim();
        if (out && out !== this.raw) {
          this.raw = out;
          this.by = new Map(Object.entries(JSON.parse(out)).filter(([, s]) => s.length));
          setShared("ray.cc.subs", Object.fromEntries(this.by)); // the popup's status and times
          cx.notify();
        }
      } catch {
        // keeps what it had
      }
      this.busy = false;
    });
  }
}

// The rows' entries after herdr's own sub-agents (agents.js tree()), with the
// tree lines continued: herdr's last one is no longer the last.
// `of`: address -> its Claude Code sub-agents. Each herdr sub-agent gets its own
// under it, one level deeper; the agent's own come last.
export function withCc(subs, cc, of, owner) {
  const entries = (list, before, parent) => list.map((s, i) => {
    const last = i === list.length - 1;
    return {
      cc: s,
      parent,
      t: { address: `cc-${s.id}`, status: s.status === "running" ? "working" : "idle" },
      lines: [...before, ...Array(Math.max(0, s.depth - 1)).fill(last ? "" : "│"), last ? "└" : "├"],
    };
  });
  const out = subs.flatMap((s) => {
    const mark = s.lines[s.lines.length - 1];
    return [s, ...entries(of(s.t.address), [...s.lines.slice(0, -1), mark === "└" ? "" : "│"], s.t.address)];
  });
  if (!cc.length) return out;
  // herdr's top-level last one is no longer the last
  const cont = out.map((s) => ({ ...s, lines: [s.lines[0] === "└" ? "├" : s.lines[0] === "" ? "│" : s.lines[0], ...s.lines.slice(1)] }));
  return [...cont, ...entries(cc, [], owner)];
}
