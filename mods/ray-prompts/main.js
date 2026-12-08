// Prompt buttons, a popup from the ray-theme status bar (workspace-status-big opens
// it with props { pane }: the pane focused when the chip was pressed). Picking one
// puts that prompt into that pane's input without pressing Enter; the popup also
// adds, edits and deletes them.
// The prompts live in prompts.json beside this file: [{ label, text }].
//
// - No app command types text without Enter (`hc send` always submits), so a
//   pick borrows the clipboard: copy → terminal.paste → the old text back.
//   Only text is put back; an image on the clipboard is lost.
// - Closing the popup cancels its tasks, so the clipboard is put back by a
//   detached shell, not by a task here.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { theme, exec, run, props, closeOverlay, readTextFile, writeTextFile, appHome, settings } from "herdr";
import { tr } from "./i18n/i18n.js";

const FILE = `${appHome()}/mods/ray-prompts/prompts.json`;
const ICONS = "mods/ray-prompts/icons";
const RESTORE_S = 0.5; // terminal.paste reads the clipboard after run() returns

// pbcopy/pbpaste read and write UTF-8 only under a UTF-8 locale; exec has none.
const UTF8 = "export LANG=en_US.UTF-8; ";

const copy = (text) => exec("sh", ["-c", `${UTF8}printf %s "$1" | pbcopy`, "sh", text]);
const clipboard = async () => (await exec("sh", ["-c", `${UTF8}pbpaste`])).stdout ?? "";
const restoreLater = (text) => exec("sh", ["-c", `${UTF8}(sleep ${RESTORE_S}; printf %s "$1" | pbcopy) >/dev/null 2>&1 &`, "sh", text]);

const icon = (name, size) => svg(`${ICONS}/${name}.svg`).size(size).flex_none();
const firstLine = (text) => String(text ?? "").split("\n").find((l) => l.trim())?.trim() ?? "";

export default class Prompts extends View {
  init(_props, cx) {
    this.prompts = [];
    this.raw = null; // the file as last read: writeTextFile's `expected`
    this.editing = null; // null: the list; -1: a new one; n: the n-th
    this.hovered = null;
    this.deleting = null;
    this.error = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.label = InputState.new({ placeholder: tr("Name, e.g. Explain in STE") });
    this.text = TextareaState.new({ placeholder: tr("The prompt to put in the terminal"), rows: 7 });
    this.text.set_auto_grow(7, 14);
    this.load(cx);
  }

  load(cx) {
    cx.spawn(async (cx) => {
      try {
        const raw = (await readTextFile(FILE)) ?? "[]";
        this.prompts = JSON.parse(raw);
        this.raw = raw;
      } catch (e) {
        this.error = tr("Couldn't read prompts.json: {e}", { e: String(e?.message ?? e) });
      }
      cx.notify();
    });
  }

  save(list, cx) {
    cx.spawn(async (cx) => {
      const raw = `${JSON.stringify(list, null, 2)}\n`;
      try {
        await writeTextFile(FILE, raw, this.raw);
        this.prompts = list;
        this.raw = raw;
        this.error = null;
        this.editing = null;
        this.handle.focus();
      } catch (e) {
        this.error = tr("Couldn't save: {e}", { e: String(e?.message ?? e) });
        this.load(cx);
      }
      cx.notify();
    });
  }

  pick(p, cx) {
    const pane = props()?.pane ?? null;
    cx.spawn(async () => {
      const old = await clipboard();
      await copy(p.text);
      closeOverlay(props().overlay);
      if (pane) run("pane.focus", { pane });
      run("terminal.paste");
      restoreLater(old);
    });
  }

  edit(index, cx) {
    const p = index >= 0 ? this.prompts[index] : { label: "", text: "" };
    this.editing = index;
    this.deleting = null;
    this.error = null;
    this.label.set_value(p.label);
    this.text.set_value(p.text);
    this.label.focus();
    cx.notify();
  }

  submit(cx) {
    const label = this.label.value().trim();
    const text = this.text.value().replace(/\s+$/, "");
    if (!label || !text.trim()) {
      this.error = tr("Give it a name and a prompt.");
      cx.notify();
      return;
    }
    const list = [...this.prompts];
    if (this.editing >= 0) list[this.editing] = { label, text };
    else list.push({ label, text });
    this.save(list, cx);
  }

  back(cx) {
    this.editing = null;
    this.error = null;
    this.handle.focus();
    cx.notify();
  }

  // ---- pieces -----------------------------------------------------------------

  iconButton(t, id, name, tip, onClick, danger = false) {
    return div().id(id).flex_none().size(26).flex().items_center().justify_center().rounded(7).cursor_pointer()
      .text_color(danger ? t.blocked : t.dim)
      .hover((s) => s.bg(danger ? `${t.blocked}22` : t.hover).text_color(danger ? t.blocked : t.foreground))
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(icon(name, 14));
  }

  pill(t, id, label, onClick, primary = false) {
    return h_flex().id(id).flex_none().h(28).px(12).gap(6).items_center().rounded(8).cursor_pointer().text_size(12.5).font_medium()
      .when(primary, (el) => el.bg(t.accent).text_color(t.background).hover((s) => s.opacity(0.9)))
      .when(!primary, (el) => el.bg(t.hover).text_color(t.foreground).hover((s) => s.bg(t.selected)))
      .on_click((_e, cx) => onClick(cx))
      .child(label);
  }

  header(t, title, right) {
    return h_flex().flex_none().h(44).px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(h_flex().size(24).flex_none().items_center().justify_center().rounded(7).bg(`${t.accent}26`).text_color(t.accent).child(icon("sparkles", 13)))
      .child(div().flex_1().min_w(0).text_size(13.5).font_semibold().text_color(t.foreground).child(title))
      .child(right);
  }

  row(t, p, i) {
    const hot = this.hovered === i;
    const deleting = this.deleting === i;
    const key = i < 9 ? String(i + 1) : "";
    return h_flex().id(`prompt-${i}`).flex_none().min_h(52).px(10).py(8).gap(10).items_center().rounded(10).cursor_pointer()
      .when(hot, (el) => el.bg(t.hover))
      .on_hover((on, cx) => {
        if (on) this.hovered = i;
        else if (this.hovered === i) this.hovered = null;
        if (!on && this.deleting === i) this.deleting = null;
        cx.notify();
      })
      .on_click((_e, cx) => this.pick(p, cx))
      .child(div().flex_none().size(22).flex().items_center().justify_center().rounded(6)
        .border_1().border_color(t.border).bg(t.background)
        .font_family(settings().font_family ?? "JetBrains Mono").text_size(11).text_color(t.dim).child(key))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().text_size(13).font_medium().text_color(t.foreground).truncate().child(p.label))
        .child(div().text_size(11.5).text_color(t.dim).truncate().child(firstLine(p.text))))
      .when(hot || deleting, (el) => el.child(h_flex().flex_none().gap(2).items_center()
        .when(!deleting, (x) => x
          .child(this.iconButton(t, `edit-${i}`, "pen", tr("Edit"), (cx) => this.edit(i, cx)))
          .child(this.iconButton(t, `delete-${i}`, "trash", tr("Delete"), (cx) => { this.deleting = i; cx.notify(); }, true)))
        .when(deleting, (x) => x
          .child(h_flex().id(`confirm-${i}`).h(26).px(10).items_center().rounded(7).cursor_pointer().text_size(12).font_medium()
            .bg(t.blocked).text_color(t.background).hover((s) => s.opacity(0.9))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => {
              cx.stop_propagation();
              this.deleting = null;
              this.save(this.prompts.filter((_, n) => n !== i), cx);
            })
            .child(tr("Delete it")))
          .child(this.iconButton(t, `cancel-${i}`, "x", tr("Cancel"), (cx) => { this.deleting = null; cx.notify(); })))));
  }

  list(t) {
    const empty = !this.prompts.length;
    return v_flex().size_full()
      .child(this.header(t, tr("Prompts"),
        h_flex().id("add").flex_none().h(28).pl(8).pr(10).gap(5).items_center().rounded(8).cursor_pointer()
          .text_size(12.5).font_medium().text_color(t.accent).bg(`${t.accent}1a`).hover((s) => s.bg(`${t.accent}33`))
          .on_click((_e, cx) => this.edit(-1, cx))
          .child(icon("plus", 13)).child(tr("Add"))))
      .child(v_flex().id("prompt-list").flex_1().min_h(0).p(6).gap(2).overflow_y_scrollbar()
        .when(empty, (el) => el.child(v_flex().py(28).gap(6).items_center().text_color(t.dim)
          .child(div().text_size(13).child(tr("No prompts yet.")))
          .child(div().text_size(11.5).child(tr("Add one with + Add.")))))
        .children(this.prompts.map((p, i) => this.row(t, p, i))))
      .when(Boolean(this.error), (el) => el.child(div().flex_none().px(14).py(6).text_size(11.5).text_color(t.blocked).child(this.error)))
      .child(h_flex().flex_none().h(32).px(14).gap(12).items_center().border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
        .child(tr("Click or 1–9: put it in the terminal (no Enter)"))
        .child(div().flex_1())
        .child("esc"));
  }

  field(t, label, child) {
    return v_flex().gap(6)
      .child(div().text_size(11.5).font_medium().text_color(t.muted).child(label))
      .child(child);
  }

  form(t) {
    const mono = settings().font_family ?? "JetBrains Mono";
    return v_flex().size_full()
      .child(this.header(t, this.editing >= 0 ? tr("Edit prompt") : tr("New prompt"),
        this.iconButton(t, "back", "x", tr("Cancel"), (cx) => this.back(cx))))
      .child(v_flex().id("prompt-form").flex_1().min_h(0).p(14).gap(14).overflow_y_scrollbar()
        .child(this.field(t, tr("Name"),
          div().h(34).px(10).flex().items_center().rounded(8).border_1().border_color(t.border).bg(t.background)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(Input.new(this.label).flex_1().h_full().text_size(13).text_color(t.foreground))))
        .child(this.field(t, tr("Prompt"),
          div().px(10).py(8).rounded(8).border_1().border_color(t.border).bg(t.background)
            .font_family(mono).text_size(12.5).text_color(t.foreground)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(Textarea.new(this.text)))))
      .when(Boolean(this.error), (el) => el.child(div().flex_none().px(14).pb(6).text_size(11.5).text_color(t.blocked).child(this.error)))
      .child(h_flex().flex_none().h(52).px(14).gap(8).items_center().justify_end().border_t(1).border_color(t.border)
        .child(this.pill(t, "form-cancel", tr("Cancel"), (cx) => this.back(cx)))
        .child(this.pill(t, "form-save", tr("Save"), (cx) => this.submit(cx), true)));
  }

  render() {
    const t = theme();
    return v_flex().id("ray-prompts").size_full().bg(t.popover).text_color(t.foreground).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (this.editing !== null || e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        const p = /^[1-9]$/.test(e.key) ? this.prompts[Number(e.key) - 1] : null;
        if (p) this.pick(p, cx);
      })
      .child(this.editing === null ? this.list(t) : this.form(t));
  }
}
