// What runs in this computer's Herdr terminals, from one `ps` a tick.
// - A terminal's shell is a child of `herdr-core hold`; HC_TERMINAL_ID in the
//   environment of what it runs (`ps eww`) names the terminal; failing that, its folder.
// - In an agent's terminal, a command is a child of the agent's foreground group that
//   is a shell `-c` or has its own process group (MCP servers share the agent's group).
//   Claude Code points such a shell's stdout at a file: that file is its output.
// - In a plain terminal, the command is the foreground group; its output is the terminal.
// - Module state: every copy (top and bottom panel) shares one store and one poll.

import { exec, agents, terminals } from "herdr";

export const store = {
  at: 0,
  busy: false,
  error: null,
  running: [], // { key, pid, pgid, address, kind: "agent" | "user", command, started, cpu, file }
  finished: [], // the same, with `ended`
};

const KEEP_FINISHED_MS = 5 * 60_000;
const MAX_FINISHED = 12;
const MIN_AGE_S = 2; // shorter ones would only flicker

const terminalOf = new Map(); // shell pid -> terminal address
const envOf = new Map(); // pid -> HC_TERMINAL_ID in its environment, or null
const fileOf = new Map(); // pid -> stdout file or null

const LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+([\d.]+)\s+(.*)$/;

// "1-02:03:04", "02:03:04", "03:04" -> seconds
function seconds(etime) {
  const [d, rest] = etime.includes("-") ? etime.split("-") : [0, etime];
  return rest.split(":").map(Number).reduce((s, n) => s * 60 + n, 0) + Number(d) * 86400;
}

const SHELL_C = /^(?:\S*\/)?(?:zsh|bash|sh|fish)\s+(?:-\S*c\S*)\s+([\s\S]*)$/;

/** The command someone asked for, from a shell wrapper's command line. */
export function commandOf(line) {
  const evald = /\beval '((?:[^']|'\\'')*)'/.exec(line);
  if (evald) return evald[1].replace(/'\\''/g, "'");
  const c = SHELL_C.exec(line);
  return c ? c[1].replace(/^(['"])([\s\S]*)\1$/, "$2") : line;
}

// A login shell's own environment can't be read (`ps e` shows none), but what it
// started inherits HC_TERMINAL_ID: read that from the shell's descendants.
async function addresses(pids) {
  const todo = pids.filter((p) => !envOf.has(p));
  if (!todo.length) return;
  for (const p of todo) envOf.set(p, null);
  const r = await exec("ps", ["eww", "-o", "pid=", "-o", "command=", "-p", todo.join(",")], { timeout: 5_000 });
  for (const line of r.stdout.split("\n")) {
    const m = /^\s*(\d+)\s/.exec(line);
    if (m) envOf.set(Number(m[1]), /\bHC_TERMINAL_ID=(\S+)/.exec(line)?.[1] ?? null);
  }
}

// Apple's own programs (ssh, make, top…) hide their environment too: then the
// shell's folder, when exactly one of this computer's terminals is there.
async function byFolder(pids) {
  if (!pids.length) return;
  const r = await exec("lsof", ["-a", "-d", "cwd", "-Fpn", "-p", pids.join(",")], { timeout: 5_000 });
  const taken = new Set(terminalOf.values());
  const here = terminals().filter((t) => !String(t.address).includes("/") && !taken.has(t.address));
  let pid = 0;
  for (const line of r.stdout.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    else if (line[0] === "n" && pid) {
      const same = here.filter((t) => t.cwd === line.slice(1));
      if (same.length === 1) terminalOf.set(pid, same[0].address);
    }
  }
}

async function files(pids) {
  const todo = pids.filter((p) => !fileOf.has(p));
  if (!todo.length) return;
  for (const p of todo) fileOf.set(p, null);
  const r = await exec("lsof", ["-a", "-d", "1", "-Fpn", "-p", todo.join(",")], { timeout: 5_000 });
  let pid = 0;
  for (const line of r.stdout.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    else if (line[0] === "n" && line.startsWith("n/") && !line.startsWith("n/dev/")) fileOf.set(pid, line.slice(1));
  }
}

export async function poll() {
  if (store.busy) return;
  store.busy = true;
  try {
    const r = await exec("ps", ["-ax", ...["pid", "ppid", "pgid", "tpgid", "tty", "etime", "%cpu", "command"].flatMap((c) => ["-o", `${c}=`])], { timeout: 5_000 });
    if (r.code !== 0) throw new Error(r.stderr.trim() || "ps failed");
    const procs = r.stdout.split("\n").map((l) => LINE.exec(l)).filter(Boolean).map((m) => ({
      pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), tpgid: Number(m[4]), tty: m[5],
      age: seconds(m[6]), cpu: Number(m[7]), line: m[8],
    }));
    const byPid = new Map(procs.map((p) => [p.pid, p]));
    const kids = new Map();
    for (const p of procs) (kids.get(p.ppid) ?? kids.set(p.ppid, []).get(p.ppid)).push(p);
    const cores = procs.filter((p) => /herdr-core\s+hold\b/.test(p.line)).map((p) => p.pid);
    const shells = cores.flatMap((c) => kids.get(c) ?? []);
    const isAgent = new Set(agents().map((a) => a.address));

    const subtree = (root) => {
      const out = [];
      const walk = (p) => { for (const k of kids.get(p.pid) ?? []) { out.push(k); walk(k); } };
      walk(root);
      return out;
    };

    const busy = shells.map((shell) => ({ shell, fg: shell.tpgid > 0 && shell.tpgid !== shell.pgid ? shell.tpgid : null }))
      .filter((b) => b.fg).map((b) => ({ ...b, tree: subtree(b.shell) }));
    const unknown = busy.filter((b) => !terminalOf.get(b.shell.pid));
    await addresses(unknown.flatMap((b) => b.tree.map((p) => p.pid)));
    for (const b of unknown) {
      const hit = b.tree.map((p) => envOf.get(p.pid)).find(Boolean);
      if (hit) terminalOf.set(b.shell.pid, hit);
    }
    await byFolder(unknown.filter((b) => !terminalOf.get(b.shell.pid)).map((b) => b.shell.pid));

    const found = [];
    for (const { shell, fg, tree } of busy) {
      const address = terminalOf.get(shell.pid);
      if (!address) continue;
      if (isAgent.has(address)) {
        const group = new Set(tree.filter((p) => p.pgid === fg).map((p) => p.pid));
        for (const p of tree) {
          if (!group.has(p.ppid) || group.has(p.pid) && !SHELL_C.test(p.line)) continue;
          found.push({ key: `${address}:${p.pid}`, pid: p.pid, pgid: p.pgid, address, kind: "agent", command: commandOf(p.line), age: p.age, cpu: cpuOf(p, kids) });
        }
      } else {
        const lead = byPid.get(fg);
        if (lead) found.push({ key: `${address}:${lead.pid}`, pid: lead.pid, pgid: lead.pgid, address, kind: "user", command: commandOf(lead.line), age: lead.age, cpu: cpuOf(lead, kids) });
      }
    }

    await files(found.filter((f) => f.kind === "agent").map((f) => f.pid));
    const now = Date.now();
    const running = found.filter((f) => f.age >= MIN_AGE_S).map(({ age, ...f }) => ({ ...f, started: now - age * 1000, file: fileOf.get(f.pid) ?? null }));
    const live = new Set(running.map((f) => f.key));
    const ended = store.running.filter((f) => !live.has(f.key)).map((f) => ({ ...f, ended: now, cpu: 0 }));
    store.finished = [...ended, ...store.finished].filter((f) => now - f.ended < KEEP_FINISHED_MS && !live.has(f.key)).slice(0, MAX_FINISHED);
    store.running = running.sort((a, b) => b.started - a.started);
    for (const pid of [...fileOf.keys()]) if (!byPid.has(pid)) fileOf.delete(pid);
    for (const pid of [...terminalOf.keys()]) if (!byPid.has(pid)) terminalOf.delete(pid);
    for (const pid of [...envOf.keys()]) if (!byPid.has(pid)) envOf.delete(pid);
    store.error = null;
  } catch (e) {
    store.error = String(e?.message ?? e);
  } finally {
    store.at = Date.now();
    store.busy = false;
  }
}

// A command's CPU is its whole tree's.
function cpuOf(p, kids) {
  let sum = p.cpu;
  for (const k of kids.get(p.pid) ?? []) sum += cpuOf(k, kids);
  return Math.round(sum);
}

// ---- Output -----------------------------------------------------------------

const TAIL_BYTES = 64 * 1024;
const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]/g;

// Progress bars redraw a line with \r: keep what the line ended up as.
// Color escapes (SGR) stay for highlight.js; the rest go.
export function clean(text) {
  return text.replace(ANSI, (m) => (/^\x1b\[[0-9;]*m$/.test(m) ? m : "")).split("\n").map((l) => {
    const parts = l.replace(/\r+$/, "").split("\r");
    return parts[parts.length - 1];
  });
}

/** The last lines a command wrote: its output file, or its terminal's screen. */
export async function readOutput(item) {
  if (item.file) {
    const r = await exec("tail", ["-c", String(TAIL_BYTES), item.file], { timeout: 5_000 });
    if (r.code !== 0) return { lines: null, error: r.stderr.trim() || "could not read the output" };
    const lines = clean(r.stdout);
    if (r.stdout.length >= TAIL_BYTES) lines.shift();
    return { lines, source: "file" };
  }
  if (item.kind === "user") {
    const r = await exec("hc", ["read", item.address, "--lines", "400"], { timeout: 5_000 });
    if (r.code !== 0) return { lines: null, error: r.stderr.trim() || "could not read the terminal" };
    const lines = clean(r.stdout);
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return { lines, source: "terminal" };
  }
  return { lines: null, source: "pipe" };
}

/** Stops a command: its process group, so what it started stops too. */
export async function stop(item) {
  const target = item.pgid === item.pid ? `-${item.pgid}` : String(item.pid);
  await exec("/bin/kill", ["-s", "INT", "--", target], { timeout: 5_000 }).catch(() => {});
}
