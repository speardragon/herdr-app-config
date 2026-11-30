#!/bin/sh
# Makes this computer's Herdr app folder a working tree of herdr-app-config,
# without changing a file in it: git learns the repo's history, and
# `git status` then shows how this computer differs. Settle that by hand
# (README.md, "다른 컴퓨터를 연결할 때"). Safe to run again.
#   sh join.sh [github account, default speardragon]
set -eu

dest="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
account="${1:-speardragon}"
url="https://github.com/speardragon/herdr-app-config.git"

[ -d "$dest/mods" ] || { echo "No Herdr app folder at $dest: open the app once first." >&2; exit 1; }
cd "$dest"

if [ ! -d .git ]; then
  git init -q -b main
  git remote add origin "$url"
fi
git config user.name speardragon
git config user.email 79521972+speardragon@users.noreply.github.com
# The private repo needs this account's token, whatever account git would pick.
git config --unset-all credential.https://github.com.helper 2>/dev/null || true
git config --add credential.https://github.com.helper ""
git config --add credential.https://github.com.helper "!f() { GH_TOKEN=\"\$(gh auth token --hostname github.com --user $account)\" gh auth git-credential \"\$@\"; }; f"

GIT_TERMINAL_PROMPT=0 git fetch -q origin
# Never checkout or reset --hard here: the app runs these files.
git rev-parse -q --verify HEAD >/dev/null || git reset -q --mixed origin/main
git branch -q -u origin/main 2>/dev/null || true
# Missing here, so nothing is overwritten; without it every app file shows up.
[ -e .gitignore ] || git checkout -q -- .gitignore

echo "joined. What differs from the repo (M changed here, D only in the repo, ?? only here):"
git status --short
