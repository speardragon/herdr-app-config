// The app folder is the herdr-app-config repo's working tree (see README.md).
// A status-bar chip counts what this computer hasn't pushed and what it hasn't
// pulled; a click opens a dialog that commits the checked files, pulls, pushes.
// - The bar copy polls `git status`, and fetches every few minutes.
// - The dialog is this mod's overlay copy; they share the state under KEY.
// - Pulling rewrites live mods (hot reload): refused while a dirty file is also
//   changed upstream, so a pull never merges into unsaved work.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { appHome, checking, closeOverlay, exec, notify, openOverlay, props, readTextFile, setShared, shared, theme } from "herdr";
import { tr } from "./i18n/i18n.js";

const KEY = "ray-sync.state";
const STATUS_MS = 10_000;
const FETCH_MS = 5 * 60_000;
const ROW_H = 26;
const MAX_ROWS = 10;
const W = 560;

// No prompt can be answered from here: fail instead of waiting on one.
const git = (args, timeout = 30_000) =>
  exec("env", ["GIT_TERMINAL_PROMPT=0", "GIT_OPTIONAL_LOCKS=0", "git", "-c", "core.quotepath=false", ...args], { cwd: appHome(), timeout });

async function must(args, timeout) {
  const r = await git(args, timeout);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `git ${args[0]} failed`);
  return r.stdout;
}

// Mods the app ships: one it adds in an update shows up untracked; not ours to push.
async function shipped() {
  try {
    return new Set(Object.keys(JSON.parse((await readTextFile(`${appHome()}/installed.json`)) ?? "{}")));
  } catch {
    return new Set();
  }
}

// `git status -z`: "XY path", a rename followed by its old path.
async function dirty() {
  const out = await must(["status", "--porcelain=v1", "-z", "--untracked-files=normal"]);
  const ship = await shipped();
  const parts = out.split("\0").filter(Boolean);
  const list = [];
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i].slice(0, 2);
    const path = parts[i].slice(3);
    if (code[0] === "R" || code[0] === "C") i++;
    const mod = /^mods\/([^/]+)\/$/.exec(path)?.[1];
    if (code === "??" && mod && ship.has(mod)) continue;
    list.push({ code, path });
  }
  return list;
}

async function counts() {
  const r = await git(["rev-list", "--left-right", "--count", "HEAD...@{u}"]);
  if (r.code !== 0) return { ahead: 0, behind: 0 };
  const [ahead, behind] = r.stdout.trim().split(/\s+/).map(Number);
  return { ahead: ahead || 0, behind: behind || 0 };
}

async function look() {
  const top = await git(["rev-parse", "--show-toplevel"], 5_000);
  if (top.code !== 0 || top.stdout.trim() !== appHome()) return { repo: false };
  return { repo: true, files: await dirty(), ...(await counts()) };
}

const state = () => shared(KEY) ?? { repo: false };
// Shared state re-renders every mod: write only what changed.
const save = (s) => {
  const next = { ...state(), ...s };
  if (JSON.stringify(next) !== JSON.stringify(state())) setShared(KEY, next);
};

// A short subject from what changed: the mods and files touched.
function subject(paths) {
  const names = [...new Set(paths.map((p) => (p.startsWith("mods/") ? p.split("/")[1] : p.replace(/\/$/, ""))))];
  const shown = names.slice(0, 4).join(", ") + (names.length > 4 ? ` +${names.length - 4}` : "");
  return `sync: ${shown}`;
}

export default class RaySync extends View {
  init(_props, cx) {
    this.dialog = Boolean(props()?.overlay);
    this.busy = false;
    this.error = null;
    if (this.dialog) {
      this.chosen = new Set((state().files ?? []).map((f) => f.path));
      this.message = InputState.new({ placeholder: tr("Commit message (blank: the changed mods' names)") });
      this.message.on("submit", (_e, cx) => cx.spawn(async (cx) => this.sync(cx)));
      this.handle = cx.focus_handle();
      this.handle.focus();
      // What it shows should be what is there now, upstream included.
      this.refresh(cx, true);
      return;
    }
    if (checking()) return;
    this.fetchedAt = 0;
    cx.timer.every(STATUS_MS, (cx) => this.refresh(cx, Date.now() - this.fetchedAt > FETCH_MS));
    this.refresh(cx, true);
  }

  refresh(cx, fetch) {
    if (this.polling) return;
    this.polling = true;
    cx.spawn(async (cx) => {
      try {
        if (fetch) {
          this.fetchedAt = Date.now();
          const r = await git(["fetch", "-q", "origin"], 60_000);
          save({ fetchError: r.code === 0 ? null : (r.stderr || r.stdout).trim() });
        }
        const s = await look();
        save({ ...s, error: null });
        if (this.dialog) {
          const known = new Set((s.files ?? []).map((f) => f.path));
          for (const p of [...this.chosen]) if (!known.has(p)) this.chosen.delete(p);
        }
      } catch (e) {
        save({ error: String(e?.message ?? e) });
      } finally {
        this.polling = false;
        cx.notify();
      }
    });
  }

  // ── Dialog ─────────────────────────────────────────────

  done() {
    closeOverlay(props().overlay);
  }

  toggle(path, cx) {
    if (this.chosen.has(path)) this.chosen.delete(path);
    else this.chosen.add(path);
    cx.notify();
  }

  async sync(cx) {
    if (this.busy) return;
    this.busy = true;
    this.error = null;
    cx.notify();
    try {
      const paths = [...this.chosen];
      if (paths.length > 0) {
        const msg = this.message.value().trim() || subject(paths);
        await must(["add", "-A", "--", ...paths]);
        await must(["commit", "-q", "-m", msg, "--", ...paths]);
      }
      await must(["fetch", "-q", "origin"], 60_000);
      let { ahead, behind } = await counts();
      if (behind > 0) {
        const incoming = (await must(["diff", "--name-only", "HEAD...@{u}"])).split("\n").filter(Boolean);
        const left = (await dirty()).map((f) => f.path);
        const clash = left.filter((p) => incoming.some((q) => q === p || q.startsWith(p)));
        if (clash.length > 0) throw new Error(tr("Local edits overlap what comes in: {files}", { files: clash.join(", ") }));
        const r = await git(["pull", "-q", "--rebase", "--autostash"], 120_000);
        if (r.code !== 0) {
          await git(["rebase", "--abort"]);
          throw new Error((r.stderr || r.stdout).trim());
        }
        ({ ahead, behind } = await counts());
      }
      if (ahead > 0) await must(["push", "-q", "origin", "HEAD:main"], 120_000);
      save({ ...(await look()), error: null, fetchError: null });
      notify({ title: tr("Config synced"), level: "success", timeout: 4000 });
      this.done();
    } catch (e) {
      this.error = String(e?.message ?? e);
      save({ ...(await look().catch(() => ({}))) });
    } finally {
      this.busy = false;
      cx.notify();
    }
  }

  row(t, f) {
    const on = this.chosen.has(f.path);
    const code = f.code === "??" ? "A" : f.code.trim()[0];
    const color = code === "D" ? t.blocked : code === "A" ? t.done : t.muted;
    return h_flex().id(`f-${f.path}`).h(ROW_H).flex_none().px(6).gap(8).items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.toggle(f.path, cx))
      .child(div().w(16).text_color(on ? t.accent : t.dim).child(on ? "☑" : "☐"))
      .child(div().w(14).text_color(color).font_semibold().child(code))
      .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.dim).child(f.path));
  }

  button(t, id, label, primary, go) {
    return h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().cursor_pointer()
      .when(primary, (el) => el.bg(t.solid).border_color(t.solid).text_color(t.solid_foreground))
      .when(!primary, (el) => el.bg(t.raised).border_color(t.input).text_color(t.foreground))
      .hover((s) => s.opacity(0.88)).on_click(go).child(label);
  }

  panel(t) {
    const s = state();
    const files = s.files ?? [];
    const n = [...this.chosen].length;
    const go = n > 0 && s.behind > 0 ? "Pull and push" : n > 0 || s.ahead > 0 ? "Push" : s.behind > 0 ? "Pull" : null;
    const run = (cx) => cx.spawn(async (cx) => this.sync(cx));
    return v_flex().id("ray-sync").track_focus(this.handle)
      .on_key_down((e, cx) => {
        const k = String(e.key).toLowerCase();
        if (k === "enter" && go) run(cx);
        else if (k === "escape") this.done();
        else return;
        cx.stop_propagation();
      })
      .size_full().min_h(0).p(18).gap(10).rounded(8).bg(t.popover).text_size(13)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(16).font_semibold().text_color(t.foreground).child(tr("Config sync")))
        .child(div().text_size(12).text_color(t.dim).child("herdr-app-config")))
      .child(div().text_color(t.muted).child(
        files.length === 0 && !s.ahead && !s.behind ? tr("In sync with GitHub.")
          : [files.length > 0 && tr("{n} changed here", { n: files.length }), s.ahead > 0 && tr("{n} commits to push", { n: s.ahead }), s.behind > 0 && tr("{n} commits to pull", { n: s.behind })].filter(Boolean).join(" · ")))
      .when(files.length > 0, (el) => el
        .child(v_flex().id("files").flex_none().h(Math.min(files.length, MAX_ROWS) * ROW_H).overflow_y_scrollbar().children(files.map((f) => this.row(t, f))))
        .child(Input.new(this.message).h(30).px(9).items_center().rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12.5)))
      .when(Boolean(this.error || s.error || s.fetchError), (el) => el.child(div().text_size(12).text_color(t.blocked).child(this.error || s.error || s.fetchError)))
      .child(div().flex_1())
      .child(h_flex().justify_end().gap(8)
        .child(this.button(t, "no", `${tr("Cancel")} (Esc)`, false, () => this.done()))
        .when(Boolean(go), (el) => el.child(this.button(t, "yes", this.busy ? tr("Syncing…") : `${tr(go)} (Enter)`, true, (_e, cx) => run(cx)))));
  }

  // ── Status-bar chip ────────────────────────────────────

  open() {
    const files = state().files?.length ?? 0;
    const height = 190 + (files > 0 ? Math.min(files, MAX_ROWS) * ROW_H + 40 : 0);
    openOverlay({ mod: "ray-sync", kind: "dialog", width: W, height });
  }

  bar(t) {
    const s = state();
    if (!s.repo) return div().size_full().bg(t.chrome).border_t(1).border_color(t.border);
    const up = (s.files?.length ?? 0) + (s.ahead ?? 0);
    const down = s.behind ?? 0;
    const bad = Boolean(s.error || s.fetchError);
    const synced = up === 0 && down === 0 && !bad;
    return h_flex().id("ray-sync-chip").size_full().px(8).gap(5).items_center().justify_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(13.5).cursor_pointer()
      .text_color(bad ? t.blocked : synced ? t.dim : t.foreground)
      .hover((st) => st.bg(t.hover))
      .tooltip(bad ? s.error || s.fetchError : synced ? tr("Config: in sync with GitHub") : tr("Config: {up} to push, {down} to pull (click to sync)", { up, down }))
      .on_click(() => this.open())
      .when(!synced && !bad, (el) => el.child(div().size(6).rounded(3).bg(t.accent)))
      .child(tr("Config"))
      .when(up > 0, (el) => el.child(`↑${up}`))
      .when(down > 0, (el) => el.child(`↓${down}`))
      .when(synced, (el) => el.child("✓"))
      .when(bad, (el) => el.child("!"));
  }

  render() {
    const t = theme();
    return this.dialog ? this.panel(t) : this.bar(t);
  }
}
