// Agent Dash in the browser, from one key: keys.json opens this mod with mod.open, it opens
// the page on the focused agent and closes itself. The work is agent-dash's own (data/web.js:
// start the server if needed, build the link); this is only a way in that doesn't need the
// dashboard window shown.
//
// A window, not a popup: a popup closes on a click beside it, and a closed overlay cancels
// the task, possibly while the server is still starting.

import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { focused, props, closeOverlay, shared, spaces, theme } from "herdr";
import { webAddress, writeSpaces } from "./web.js";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export default class AgentDashWeb extends View {
  init(_props, cx) {
    // Read the target before anything can move focus. The page ignores one that isn't an agent.
    const at = focused();
    this.scope = at?.agent ?? at?.shown ?? at?.terminal ?? "all";
    this.error = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.spawn(async (cx) => this.open(cx));
  }

  async open(cx) {
    try {
      const url = await webAddress({ scope: this.scope, lens: "overview", call: null });
      // The page draws spaces as the app does; their logos and colors are only readable here.
      const logos = shared("space.logos") ?? {};
      const colors = shared("space.colors") ?? {};
      await writeSpaces(spaces().map((sp) => ({ id: sp.id, name: sp.name, logo: logos[sp.id] ?? null, color: colors[sp.id] ?? null })));
      cx.open_url(url);
      closeOverlay(props().overlay);
    } catch (error) {
      this.error = error?.message ?? String(error);
      cx.notify();
    }
  }

  render() {
    const t = theme();
    const failed = this.error !== null;
    return h_flex()
      .id("agent-dash-web")
      .track_focus(this.handle)
      // Once it has failed, any key or a click closes it
      .on_key_down((_event, cx) => {
        if (failed) closeOverlay(props().overlay);
        cx.stop_propagation();
      })
      .on_click(() => failed && closeOverlay(props().overlay))
      .size_full()
      .px(16)
      .gap(10)
      .items_center()
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .child(failed ? div().text_color(t.blocked).font_semibold().child("!") : div().text_color(t.working).frames(SPINNER, 90))
      .child(div().flex_1().min_w(0).truncate().text_color(failed ? t.foreground : t.muted).child(failed ? this.error : "웹 대시보드를 여는 중…"));
  }
}
