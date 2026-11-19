// Prompt buttons, a strip above the status bar: pressing one puts that prompt
// into the focused terminal's input without pressing Enter.
// The prompts live in prompts.json beside this file: [{ label, text }].
//
// - No app command types text without Enter (`hc send` always submits), so a
//   press borrows the clipboard: copy → terminal.paste → the old text back.
//   Only text is put back; an image on the clipboard is lost.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, exec, run, focused, readTextFile, appHome, nextCommand } from "herdr";

const FILE = `${appHome()}/mods/ray-prompts/prompts.json`;
const RESTORE_MS = 400; // terminal.paste reads the clipboard after run() returns

// pbcopy/pbpaste read and write UTF-8 only under a UTF-8 locale; exec has none.
const UTF8 = "export LANG=en_US.UTF-8; ";

async function copy(text) {
  await exec("sh", ["-c", `${UTF8}printf %s "$1" | pbcopy`, "sh", text]);
}

async function clipboard() {
  return (await exec("sh", ["-c", `${UTF8}pbpaste`])).stdout ?? "";
}

export default class Prompts extends View {
  init(_props, cx) {
    this.prompts = [];
    this.pane = null;
    this.load(cx);
    cx.timer.every(5_000, (cx) => this.load(cx));
    // `ray-prompts.put:<n>` (keys.json or `herdr-app do`): the n-th prompt, 1-based.
    cx.spawn(async (cx) => {
      for (;;) {
        const m = /^put:(\d+)$/.exec(await nextCommand());
        const p = m && this.prompts[Number(m[1]) - 1];
        if (p) {
          this.pane = focused()?.pane ?? null;
          this.put(p.text, cx);
        }
      }
    });
  }

  load(cx) {
    cx.spawn(async (cx) => {
      try {
        const list = JSON.parse((await readTextFile(FILE)) ?? "[]");
        if (JSON.stringify(list) !== JSON.stringify(this.prompts)) {
          this.prompts = list;
          cx.notify();
        }
      } catch {
        // a broken file keeps the last good list
      }
    });
  }

  put(text, cx) {
    // Taken at mouse down, before the press can move focus to this strip.
    const pane = this.pane;
    cx.spawn(async (cx) => {
      const old = await clipboard();
      await copy(text);
      if (pane) run("pane.focus", { pane });
      run("terminal.paste");
      await cx.sleep(RESTORE_MS);
      await copy(old);
    });
  }

  button(t, p, i) {
    return h_flex().id(`prompt-${i}`).h(22).px(10).gap(6).items_center().rounded(6)
      .border_1().border_color(t.border).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(p.text)
      .on_mouse_down("left", () => { this.pane = focused()?.pane ?? null; })
      .on_click((_e, cx) => this.put(p.text, cx))
      .child(svg("mods/workspace-chrome/terminal.svg").size(12).flex_none())
      .child(div().child(p.label));
  }

  render() {
    const t = theme();
    return h_flex().id("prompts").size_full().px(12).gap(6).items_center()
      .bg(t.chrome).border_t(1).border_color(t.border).text_size(12.5)
      .children(this.prompts.map((p, i) => this.button(t, p, i)));
  }
}
