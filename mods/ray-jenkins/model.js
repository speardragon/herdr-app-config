// The stage view's model: jk's durations as seconds, stage states, and a
// Jenkins-like grid (stages x recent builds, with average stage times).

import { tr } from "./i18n/i18n.js";

const UNIT = { h: 3600, m: 60, s: 1, ms: 0.001 };

// "1m7s" -> 67, "0s" -> 0, "183ms" -> 0.183; null when there's no duration.
export function seconds(text) {
  let total = 0;
  let found = false;
  for (const [, n, unit] of String(text ?? "").matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    found = true;
    total += Number(n) * UNIT[unit];
  }
  return found ? total : null;
}

export function duration(secs) {
  if (secs === null || secs === undefined) return "";
  const s = Math.round(secs);
  if (s < 60) return tr("{s}s", { s });
  if (s < 3600) return s % 60 ? tr("{m}m {s}s", { m: Math.floor(s / 60), s: s % 60 }) : tr("{n}m", { n: s / 60 });
  return tr("{h}h {m}m", { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
}

// jk's own duration text in the reader's words ("10m31s" -> "10분 31초").
export function human(text) {
  const secs = seconds(text);
  return secs === null ? String(text ?? "") : duration(secs);
}

export function stageKind(status) {
  if (status === "SUCCESS") return "ok";
  if (["FAILED", "FAILURE", "ERROR"].includes(status)) return "failed";
  if (["IN_PROGRESS", "RUNNING", "PAUSED_PENDING_INPUT", "QUEUED"].includes(status)) return "running";
  if (status === "UNSTABLE") return "unstable";
  if (status === "ABORTED") return "aborted";
  if (["NOT_EXECUTED", "SKIPPED"].includes(status)) return "skipped";
  return "other";
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// builds: newest first. Stages keep the order of the build that ran the most
// of them; averages come from stages and builds that succeeded.
export function buildGrid(builds) {
  const stages = [];
  for (const b of [...builds].sort((x, y) => y.stages.length - x.stages.length)) {
    for (const s of b.stages) if (!stages.includes(s.name)) stages.push(s.name);
  }
  const avg = stages.map((name) => mean(builds
    .flatMap((b) => b.stages.filter((s) => s.name === name && stageKind(s.status) === "ok"))
    .map((s) => seconds(s.duration))
    .filter((v) => v !== null)));
  const avgTotal = mean(builds.filter((b) => b.kind === "ok").map((b) => seconds(b.duration)).filter((v) => v !== null));
  const rows = builds.map((build) => ({
    build,
    cells: stages.map((name, i) => {
      const s = build.stages.find((x) => x.name === name);
      if (!s) return null;
      const secs = seconds(s.duration);
      const k = stageKind(s.status);
      // A running stage fills its cell as it nears the stage's average time.
      const fill = k === "running" && avg[i] ? Math.min(0.95, secs / avg[i]) : null;
      return { kind: k, secs, fill };
    }),
  }));
  return { stages, avg, avgTotal, rows };
}

// Share of a running build done, from jk's elapsed and estimated time.
export function progress(build) {
  const done = seconds(build?.duration);
  const total = seconds(build?.estimate);
  return done !== null && total ? Math.min(0.98, done / total) : null;
}

const pad = (n) => String(n).padStart(2, "0");

export function startedAt(ms) {
  if (!ms) return { day: "", time: "" };
  const d = new Date(ms);
  return { day: tr("{month}/{day}", { month: d.getMonth() + 1, day: pad(d.getDate()) }), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
