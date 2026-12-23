#!/bin/sh
# Removes a carpinote installed by install.sh:
#
#   sh ~/.local/share/carpinote/uninstall.sh [--stop] [--purge] [--dry-run]
#   curl -fsSL https://raw.githubusercontent.com/Joacohbc/carpinote/main/uninstall.sh | sh -s -- [options]
#
# Removes carpinote, the menu entry, the icons, the MIME type and the cache. Drafts and staging
# (~/.local/share/carpinote/drafts and staging) and settings and exports (~/.config/carpinote) stay unless
# --purge. A running carpinote is only stopped with --stop.
#
# Environment: CARPINOTE_BIN_DIR (default ~/.local/bin), the XDG_* base directories.
set -eu

BIN_DIR="${CARPINOTE_BIN_DIR:-$HOME/.local/bin}"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/carpinote"
CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/carpinote"

say() { printf 'carpinote: %s\n' "$*"; }
die() { printf 'carpinote: error: %s\n' "$*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

usage() {
  cat <<'EOF'
Usage: uninstall.sh [--stop] [--purge] [--dry-run]

Removes a carpinote installed by install.sh.

  --stop     stop a running carpinote before removing files
  --purge    also remove drafts, staging, settings and cache
  --dry-run  show what would be removed without changing anything
  -h, --help show this help

Environment:
  CARPINOTE_BIN_DIR   install directory (default: ~/.local/bin)
  XDG_DATA_HOME, XDG_CONFIG_HOME, XDG_CACHE_HOME
EOF
}

STOP=0 PURGE=0 DRY_RUN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --stop) STOP=1 ;;
    --purge) PURGE=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h | --help) usage; exit 0 ;;
    *) die "unknown option $1 (use --stop, --purge, --dry-run or --help)" ;;
  esac
  shift
done

remove() {
  for path in "$@"; do
    [ -e "$path" ] || [ -L "$path" ] || continue
    if [ "$DRY_RUN" = 1 ]; then say "would remove $path"; continue; fi
    rm -rf -- "$path"
    say "removed $path"
  done
}

running() { pgrep -x carpinote >/dev/null 2>&1; }

stop_carpinote() {
  running || return 0
  [ "$STOP" = 1 ] || die "carpinote is running: close it or run again with --stop"
  if [ "$DRY_RUN" = 1 ]; then say "would stop carpinote"; return; fi
  pkill -x carpinote 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    running || { say "stopped carpinote"; return; }
    sleep 0.5
  done
  die "carpinote did not stop; nothing was removed"
}

stop_carpinote

remove "$BIN_DIR/carpinote" "$BIN_DIR/.carpinote.new"
remove "$DATA_DIR/applications/carpinote.desktop"
remove "$DATA_DIR/mime/packages/carpinote.xml"
remove "$DATA_DIR"/icons/hicolor/*/apps/carpinote.png
remove "$DATA_DIR/carpinote/uninstall.sh"
remove "$CACHE_DIR"
if [ "$DRY_RUN" = 0 ]; then
  has update-desktop-database && update-desktop-database "$DATA_DIR/applications" >/dev/null 2>&1 || true
  has gtk-update-icon-cache && gtk-update-icon-cache -f -t -q "$DATA_DIR/icons/hicolor" >/dev/null 2>&1 || true
  has update-mime-database && update-mime-database "$DATA_DIR/mime" >/dev/null 2>&1 || true
fi

if [ "$PURGE" = 0 ]; then
  if [ "$DRY_RUN" = 1 ]; then
    [ -d "$DATA_DIR/carpinote" ] && say "would remove $DATA_DIR/carpinote if empty"
  else
    rmdir "$DATA_DIR/carpinote" 2>/dev/null || true
  fi
  [ -d "$DATA_DIR/carpinote" ] && say "kept drafts and data in $DATA_DIR/carpinote"
  [ -d "$CONFIG_DIR" ] && say "kept settings in $CONFIG_DIR"
  if [ "$DRY_RUN" = 1 ]; then
    say "dry run: nothing was removed (--purge would also remove $DATA_DIR/carpinote and $CONFIG_DIR)"
  else
    say "carpinote was uninstalled (--purge also removes drafts and settings)"
  fi
  exit 0
fi

drafts=$(find "$DATA_DIR/carpinote/drafts" -type f 2>/dev/null | wc -l | tr -d ' ')
if [ "${drafts:-0}" -gt 0 ]; then
  if [ "$DRY_RUN" = 1 ]; then say "would discard $drafts draft file(s)"; else say "discarding $drafts draft file(s)"; fi
fi
remove "$DATA_DIR/carpinote" "$CONFIG_DIR"
if [ "$DRY_RUN" = 1 ]; then say "dry run: nothing was removed"; else say "carpinote was uninstalled with its drafts and settings"; fi
