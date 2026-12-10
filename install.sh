#!/bin/sh
# Installs this repo's layout, mods, keys and settings into a Herdr app folder
# (default ~/.config/herdr-app; HERDR_APP_HOME picks another). Safe to run
# again: whatever it replaces is moved to <app folder>/.install-spare/old-<time>/
# first, and ntfy-notify's config.js (your own topic) is kept.
#   sh install.sh [--keep-settings] [--keep-keys] [--keep-mine]
#   --keep-settings  leave your settings.json (fonts, colors, sounds)
#   --keep-keys      leave your keys.json (the panels lose their keys, not their buttons)
#   --keep-mine      both
set -eu

keep_settings=0
keep_keys=0
for arg in "$@"; do
  case "$arg" in
    --keep-settings) keep_settings=1 ;;
    --keep-keys) keep_keys=1 ;;
    --keep-mine) keep_settings=1; keep_keys=1 ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (see --help)" >&2; exit 1 ;;
  esac
done

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
dest="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
stamp=$(date +%Y%m%d%H%M%S)
tmp="$dest/.install-spare/tmp"
old="$dest/.install-spare/old-$stamp"

# The app folder is itself a clone (join.sh): git pull, not this, brings changes.
if [ "$here" = "$(CDPATH= cd -- "$dest" 2>/dev/null && pwd)" ]; then
  echo "This repo is the app folder itself: use git pull (or the Config chip) instead." >&2
  exit 1
fi

if [ ! -d "$dest/mods" ] || [ ! -d "$dest/layouts" ]; then
  echo "No Herdr app folder at $dest." >&2
  echo "Install the Herdr app and open it once, then run this again." >&2
  exit 1
fi

# A mod is put in place whole, by a move from the same disk: the app reads a
# new mod folder's mod.json the moment the folder shows up, so it must not
# show up half copied.
rm -rf "$tmp"
mkdir -p "$tmp" "$old"

for src in "$here"/mods/*/; do
  name=$(basename "$src")
  cp -R "$src" "$tmp/$name"
  if [ -d "$dest/mods/$name" ]; then
    [ -f "$dest/mods/$name/config.js" ] && [ "$name" = "ntfy-notify" ] && cp "$dest/mods/$name/config.js" "$tmp/$name/config.js"
    mkdir -p "$old/mods"
    mv "$dest/mods/$name" "$old/mods/$name"
  fi
  mv "$tmp/$name" "$dest/mods/$name"
  echo "mod      $name"
done

# Where the Mods panel (ray-mods) gets updates from: given once, then it is
# this computer's own record (which commit is installed here).
if [ -f "$here/seed/ray-mods/registry.json" ] && [ ! -f "$dest/ray-mods/registry.json" ]; then
  mkdir -p "$dest/ray-mods"
  cp "$here/seed/ray-mods/registry.json" "$dest/ray-mods/registry.json"
  echo "seed     ray-mods/registry.json (update sources)"
fi

# ntfy-notify needs a topic of its own: whoever knows it can read the notices.
cfg="$dest/mods/ntfy-notify/config.js"
if [ ! -f "$cfg" ]; then
  topic="herdr-$(LC_ALL=C tr -dc 'a-z0-9' </dev/urandom | head -c 16)"
  sed "s/CHANGE-ME-TOPIC/$topic/" "$cfg.example" 2>/dev/null >"$cfg" || sed "s/CHANGE-ME-TOPIC/$topic/" "$dest/mods/ntfy-notify/config.example.js" >"$cfg"
  echo "ntfy     topic $topic  (subscribe to it in the ntfy app to get the notices)"
fi

put() { # put <file in repo> <path under the app folder>
  from="$here/$1"
  to="$dest/$2"
  if [ -f "$to" ] && cmp -s "$from" "$to"; then
    echo "same     $2"
    return
  fi
  if [ -f "$to" ]; then
    mkdir -p "$old/$(dirname "$2")"
    mv "$to" "$old/$2"
  fi
  cp "$from" "$tmp/put" && mv "$tmp/put" "$to"
  echo "file     $2"
}
put layouts/ray-theme.json layouts/ray-theme.json
if [ "$keep_keys" = 1 ]; then echo "kept     keys.json (yours)"; else put keys.json keys.json; fi
if [ "$keep_settings" = 1 ]; then echo "kept     settings.json (yours)"; else put settings.json settings.json; fi

rmdir "$old" 2>/dev/null || true

# Show the layout and check every mod, when the app can be reached.
herdr=""
for c in herdr-app /Applications/Herdr.app/Contents/MacOS/Herdr "$HOME/Applications/Herdr.app/Contents/MacOS/Herdr"; do
  if command -v "$c" >/dev/null 2>&1; then herdr="$c"; break; fi
done
if [ -n "$herdr" ]; then
  bad=0
  for src in "$here"/mods/*/; do
    name=$(basename "$src")
    "$herdr" check "$dest/mods/$name" >/dev/null 2>&1 || { echo "CHECK FAILED: $name" >&2; bad=1; }
  done
  [ "$bad" = 0 ] && echo "check    every mod loads"
  "$herdr" do layout.switch '{"name":"ray-theme"}' >/dev/null 2>&1 && echo "layout   ray-theme shown" || echo "layout   open the app and pick ray-theme (Settings, or the command palette)"
else
  echo "app      herdr-app not found: open the app and pick the ray-theme layout"
fi

# Tools some mods use; each mod hides what it can't do without one.
while read -r tool what; do
  command -v "$tool" >/dev/null 2>&1 || echo "missing  $tool (optional): $what"
done <<'TOOLS'
gh PR panel, the PR chip on pane headers, mod updates
hc terminals; comes with Herdr
jk Jenkins builds panel and chip (a company tool: ignore it if you have none)
codex Codex usage, sessions and restart
claude Claude Code usage, sessions and agent restore
python3 agent dashboard
sqlite3 Codex usage (faster with it) and Codex messages in the chat panel
TOOLS
echo "done. Restart the app if something looks stale."
