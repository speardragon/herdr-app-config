// Colors for command output, as runs of { text, color, bold }.
// - A line with SGR escapes (the program colored it) keeps the program's colors.
// - Otherwise the line's meaning picks one color: errors, warnings, success,
//   a typed command; stack frames and blank-ish noise are dimmed.
// Colors are the theme's ansi0..15, so it reads right in light and dark layouts.

const SGR = /\x1b\[([0-9;]*)m/g;

const ERROR = /\berr!|\b(error|errors|fail(?:ed|ure|s)?|fatal|exception|panic|traceback|denied|refused|cannot|can't|unable|not found|missing|segmentation fault|killed)\b|[✗✘×❌]|^E\s/i;
const WARN = /\b(warn(?:ing)?s?|deprecated|skipp(?:ed|ing)|retry(?:ing)?|timeout|timed out)\b|⚠/i;
const OK = /\b(success(?:ful(?:ly)?)?|succeeded|passed|pass|done|ok|compiled|built|ready|listening|complete[d]?|finished)\b|[✓✔✅]/i;
const PROMPT = /^\s*(?:[$❯➜>]|\w+@[\w.-]+[:~])\s/;
const FRAME = /^\s+at\s|^\s+File ".*", line \d+/;

const plain = (line) => line.replace(SGR, "");

function byMeaning(t, line) {
  if (!line.trim()) return [{ text: line }];
  if (FRAME.test(line)) return [{ text: line, color: t.dim }];
  if (PROMPT.test(line)) return [{ text: line, color: t.accent, bold: true }];
  if (ERROR.test(line) && !/\b0 (errors?|failed|failures?)\b/i.test(line)) return [{ text: line, color: t.ansi9 ?? t.ansi1 }];
  if (WARN.test(line)) return [{ text: line, color: t.ansi11 ?? t.ansi3 }];
  if (OK.test(line)) return [{ text: line, color: t.ansi10 ?? t.ansi2 }];
  return [{ text: line }];
}

// 256-color index -> hex (16..255); 0..15 come from the theme.
function xterm(n, t) {
  if (n < 16) return t[`ansi${n}`];
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return `#${v.toString(16).padStart(2, "0").repeat(3)}`;
  }
  const i = n - 16;
  const level = (x) => (x ? 55 + x * 40 : 0).toString(16).padStart(2, "0");
  return `#${level(Math.floor(i / 36))}${level(Math.floor(i / 6) % 6)}${level(i % 6)}`;
}

function byEscapes(t, line) {
  const runs = [];
  let color = null;
  let bold = false;
  let dim = false;
  let at = 0;
  const push = (text) => { if (text) runs.push({ text, color: dim && !color ? t.dim : color, bold }); };
  for (const m of line.matchAll(SGR)) {
    push(line.slice(at, m.index));
    at = m.index + m[0].length;
    const codes = (m[1] || "0").split(";").map(Number);
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) { color = null; bold = false; dim = false; }
      else if (c === 1) bold = true;
      else if (c === 2) dim = true;
      else if (c === 22) { bold = false; dim = false; }
      else if (c === 39) color = null;
      else if (c >= 30 && c <= 37) color = t[`ansi${c - 30}`];
      else if (c >= 90 && c <= 97) color = t[`ansi${c - 90 + 8}`];
      else if (c === 38 && codes[i + 1] === 5) { color = xterm(codes[i + 2] ?? 7, t); i += 2; }
      else if (c === 38 && codes[i + 1] === 2) {
        const hex = codes.slice(i + 2, i + 5).map((v) => (v ?? 0).toString(16).padStart(2, "0")).join("");
        color = `#${hex}`;
        i += 4;
      } else if (c === 48 && (codes[i + 1] === 5 || codes[i + 1] === 2)) i += codes[i + 1] === 5 ? 2 : 4;
    }
  }
  push(line.slice(at));
  return runs;
}

/** A line's colored runs; a run without `color` uses the default text color. */
export function runs(t, line) {
  return /\x1b\[[0-9;]*m/.test(line) ? byEscapes(t, line) : byMeaning(t, line);
}

export { plain };
