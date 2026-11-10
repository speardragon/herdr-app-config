// Everything ray-jenkins asks of the `jk` CLI (no JSON output: it reads the
// tables and summaries jk prints for people).
//   jk list                 one row per configured pipeline with its last build
//   jk status -n N <name>   one build: header, start, params, stages
//   ~/.config/jk/config.yaml   how the pipelines are grouped (stage, prod, ...)

import { exec, home, readTextFile } from "herdr";

const RUNNING = new Set(["RUNNING", "QUEUED", "PENDING", "BUILDING", "IN_PROGRESS"]);

export function kind(status) {
  if (RUNNING.has(status)) return "running";
  if (status === "SUCCESS") return "ok";
  if (status === "FAILURE") return "failed";
  return "other";
}

// jk takes its server and token from its config, which often reads them from
// variables the person exports in their shell setup (${JENKINS_TOKEN}, often in
// .zshrc). The app's own environment may lack those, so jk runs in their
// shell as a terminal would start it: login and interactive.
const IN_SHELL = 'exec "${SHELL:-/bin/sh}" -lic \'exec "$@"\' sh "$@"';
const inShell = (argv, timeout) => exec("/bin/sh", ["-c", IN_SHELL, "sh", ...argv], { timeout });

// An interactive shell may print its own greeting first: the table starts at NAME.
function parseList(stdout) {
  const all = stdout.split("\n").filter((l) => l.trim());
  const head = all.findIndex((l) => /^NAME\s+BUILD\s+STATUS/.test(l.trim()));
  if (head < 0) return [];
  return all.slice(head + 1)
    .map((line) => {
      const [name, build = "", status = "", duration = "", started = "", job = ""] = line.trim().split(/\s{2,}/);
      const upper = status.toUpperCase();
      return { name, build: Number(build.replace(/^#/, "")) || 0, status: upper, kind: kind(upper), duration, started, job };
    })
    .filter((row) => row.name);
}

// { state: "ready", rows } | { state: "offline", error } | { state: "missing" }
// "missing": jk isn't installed; "offline": it ran but failed (no VPN, bad token).
export async function readJobs() {
  let r;
  try {
    r = await inShell(["jk", "list"], 30_000);
  } catch (error) {
    return { state: "offline", error: String(error) };
  }
  if (r.code === 127) return { state: "missing" };
  if (r.code !== 0) {
    const error = (r.stderr || r.stdout).trim().split("\n")[0] ?? "";
    return { state: "offline", error };
  }
  return { state: "ready", rows: parseList(r.stdout) };
}

// "edu-core-prod #80  RUNNING  9m40s / ~14m45s", "started: <iso>   Started by …",
// "params:" + "  K=V" lines, "stages:" + "  <name>  <STATUS>  <duration>" lines.
export function parseStatus(text) {
  const lines = text.split("\n");
  const headAt = lines.findIndex((l) => /^\S.*#\d+\s{2,}[A-Z_]+/.test(l));
  if (headAt < 0) return null;
  const head = lines[headAt].match(/#(\d+)\s{2,}([A-Z_]+)\s{2,}(\S+)(?:\s*\/\s*~(\S+))?/);
  if (!head) return null;
  const build = { number: Number(head[1]), status: head[2], kind: kind(head[2]), duration: head[3], estimate: head[4] ?? null, started: null, cause: "", params: [], stages: [] };
  let section = null;
  for (const line of lines.slice(headAt + 1)) {
    const started = line.match(/^started:\s+(\S+)\s*(.*)$/);
    if (started) {
      build.started = Date.parse(started[1]) || null;
      build.cause = started[2].trim();
      continue;
    }
    if (/^params:\s*$/.test(line)) { section = "params"; continue; }
    if (/^stages:\s*$/.test(line)) { section = "stages"; continue; }
    if (/^\S/.test(line)) { section = null; continue; }
    const item = line.trim();
    if (!item) continue;
    if (section === "params") {
      const eq = item.indexOf("=");
      if (eq > 0) build.params.push({ key: item.slice(0, eq), value: item.slice(eq + 1) });
    } else if (section === "stages") {
      const [name, status = "", duration = ""] = item.split(/\s{2,}/);
      build.stages.push({ name, status: status.toUpperCase(), duration });
    }
  }
  return build;
}

// Several builds of one pipeline in one shell (its start is the slow part).
export async function readBuilds(name, numbers) {
  if (!numbers.length) return [];
  const script = 'for n in "$@"; do printf "@@ %s\\n" "$n"; jk status -n "$n" "$0" 2>&1; done';
  const r = await inShell(["/bin/sh", "-c", script, name, ...numbers.map(String)], 60_000);
  return r.stdout.split(/^@@ /m).slice(1).map((part) => parseStatus(part)).filter(Boolean);
}

// Pipeline groups from jk's config: [{ name, pipelines: [names] }] (empty if
// the config has none or can't be read).
export async function readGroups() {
  const text = await readTextFile(`${home()}/.config/jk/config.yaml`).catch(() => null);
  if (!text) return [];
  const groups = [];
  let inGroups = false;
  let groupIndent = -1;
  for (const line of text.split("\n")) {
    if (/^\S/.test(line)) {
      inGroups = /^groups:\s*$/.test(line);
      groupIndent = -1;
      continue;
    }
    const item = inGroups && line.match(/^(\s*)- name:\s*["']?([^"'#\s]+)/);
    if (!item) continue;
    const indent = item[1].length;
    if (groupIndent < 0 || indent <= groupIndent) {
      groupIndent = indent;
      groups.push({ name: item[2], pipelines: [] });
    } else {
      groups[groups.length - 1].pipelines.push(item[2]);
    }
  }
  return groups;
}

export function openJob(name, number) {
  return inShell(["jk", "open", ...(number ? ["-n", String(number)] : []), name], 15_000).catch(() => null);
}

// A terminal that follows the build's console log, then stays open as a shell.
export function logArgv(name, number, endText) {
  const script = 'jk log -f -n "$1" "$2"; printf "\\n%s\\n" "$3"; exec "${SHELL:-/bin/sh}" -l';
  return ["/bin/sh", "-c", `exec "\${SHELL:-/bin/sh}" -lic '${script}' sh "$@"`, "sh", String(number), name, endText];
}
