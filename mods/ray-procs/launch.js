// Starting a command from the panel: a hidden core terminal (no pane, no tab) in the
// chosen folder, the command typed into its shell as if someone had typed it.
// - Typed into a shell, not run as the terminal's program: procs.js finds a running
//   command by the shell's foreground group, and the shell keeps its output readable
//   (`hc read`) after the command ends.
// - The shells this panel made are kept in localStorage ("launched"); an idle one in
//   the same folder is used again, so finished runs don't pile up shells.

import { exec, hc, home, terminals } from "herdr";

const RECENT_MAX = 8;

const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "") ?? fallback;
  } catch {
    return fallback;
  }
};

/** address -> { cwd, command } of the shells this panel started, still alive. */
export function launched() {
  const all = read("launched", {});
  const live = new Set(terminals().filter((k) => !k.state || k.state === "live").map((k) => k.address));
  const kept = Object.fromEntries(Object.entries(all).filter(([address]) => live.has(address)));
  if (Object.keys(kept).length !== Object.keys(all).length) localStorage.setItem("launched", JSON.stringify(kept));
  return kept;
}

const remember = (address, cwd, command) => {
  localStorage.setItem("launched", JSON.stringify({ ...launched(), [address]: { cwd, command } }));
};

/** The last runs, newest first: [{ cwd, command }]. */
export const recent = () => read("recent", []);

function addRecent(cwd, command) {
  const rest = recent().filter((r) => r.cwd !== cwd || r.command !== command);
  localStorage.setItem("recent", JSON.stringify([{ cwd, command }, ...rest].slice(0, RECENT_MAX)));
}

export function forgetRecent(entry) {
  localStorage.setItem("recent", JSON.stringify(recent().filter((r) => r.cwd !== entry.cwd || r.command !== entry.command)));
}

/** "~/x" -> "/Users/me/x"; trailing slashes go. */
export function expand(path) {
  const p = path.trim().replace(/\/+$/, "") || "~";
  return p === "~" ? home() : p.startsWith("~/") ? `${home()}${p.slice(1)}` : p;
}

/** "/Users/me/x" -> "~/x" */
export const tilde = (path) => (path && path.startsWith(home()) ? `~${path.slice(home().length)}` : path ?? "");

/**
 * Runs `command` in `cwd`. `busy`: addresses running something now (not to reuse).
 * -> the terminal's address; throws with hc's message.
 */
export async function launch(cwd, command, busy) {
  const dir = expand(cwd);
  const idle = Object.entries(launched()).find(([address]) => !busy.has(address)
    && terminals().find((k) => k.address === address)?.cwd === dir)?.[0];
  let address = idle;
  if (!address) {
    const r = await hc(["run", "--bg", "--json", "--no-parent", "--cwd", dir]);
    if (r.code !== 0) throw new Error(r.stderr.trim() || r.stdout.trim() || "hc run failed");
    address = JSON.parse(r.stdout).address;
  }
  const sent = await hc(["send", address, command]);
  if (sent.code !== 0) throw new Error(sent.stderr.trim() || "hc send failed");
  remember(address, dir, command);
  addRecent(tilde(dir), command);
  return address;
}

/** Ends a shell this panel started and removes it. */
export async function close(address) {
  // rm only takes a finished terminal: a few tries while the kill lands.
  await exec("sh", ["-c", 'hc kill "$1"; for i in 1 2 3 4 5 6; do hc rm "$1" && exit 0; sleep 0.3; done', "sh", address], { timeout: 10_000 }).catch(() => {});
  const all = read("launched", {});
  delete all[address];
  localStorage.setItem("launched", JSON.stringify(all));
}
