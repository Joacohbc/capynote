#!/bin/sh
# Removes a capynote installed by install.sh:
#
#   sh ~/.local/share/capynote/uninstall.sh [--stop] [--purge] [--dry-run]
#   curl -fsSL https://raw.githubusercontent.com/Joacohbc/capynote/main/uninstall.sh | sh -s -- [options]
#
# Removes capynote, the menu entry, the icons, the MIME type and the cache. Drafts and staging
# (~/.local/share/capynote/drafts and staging) and settings and exports (~/.config/capynote) stay unless
# --purge. A running capynote is only stopped with --stop.
#
# Environment: CAPYNOTE_BIN_DIR (default ~/.local/bin), the XDG_* base directories.
set -eu

BIN_DIR="${CAPYNOTE_BIN_DIR:-$HOME/.local/bin}"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/capynote"
CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/capynote"

say() { printf 'capynote: %s\n' "$*"; }
die() { printf 'capynote: error: %s\n' "$*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

usage() {
  cat <<'EOF'
Usage: uninstall.sh [--stop] [--purge] [--dry-run]

Removes a capynote installed by install.sh.

  --stop     stop a running capynote before removing files
  --purge    also remove drafts, staging, settings and cache
  --dry-run  show what would be removed without changing anything
  -h, --help show this help

Environment:
  CAPYNOTE_BIN_DIR   install directory (default: ~/.local/bin)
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

running() { pgrep -x capynote >/dev/null 2>&1; }

stop_capynote() {
  running || return 0
  [ "$STOP" = 1 ] || die "capynote is running: close it or run again with --stop"
  if [ "$DRY_RUN" = 1 ]; then say "would stop capynote"; return; fi
  pkill -x capynote 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    running || { say "stopped capynote"; return; }
    sleep 0.5
  done
  die "capynote did not stop; nothing was removed"
}

stop_capynote

remove "$BIN_DIR/capynote" "$BIN_DIR/.capynote.new"
remove "$DATA_DIR/applications/capynote.desktop"
remove "$DATA_DIR/mime/packages/capynote.xml"
remove "$DATA_DIR"/icons/hicolor/*/apps/capynote.png
remove "$DATA_DIR/capynote/uninstall.sh"
remove "$CACHE_DIR"
if [ "$DRY_RUN" = 0 ]; then
  has update-desktop-database && update-desktop-database "$DATA_DIR/applications" >/dev/null 2>&1 || true
  has gtk-update-icon-cache && gtk-update-icon-cache -f -t -q "$DATA_DIR/icons/hicolor" >/dev/null 2>&1 || true
  has update-mime-database && update-mime-database "$DATA_DIR/mime" >/dev/null 2>&1 || true
fi

if [ "$PURGE" = 0 ]; then
  if [ "$DRY_RUN" = 1 ]; then
    [ -d "$DATA_DIR/capynote" ] && say "would remove $DATA_DIR/capynote if empty"
  else
    rmdir "$DATA_DIR/capynote" 2>/dev/null || true
  fi
  [ -d "$DATA_DIR/capynote" ] && say "kept drafts and data in $DATA_DIR/capynote"
  [ -d "$CONFIG_DIR" ] && say "kept settings in $CONFIG_DIR"
  if [ "$DRY_RUN" = 1 ]; then
    say "dry run: nothing was removed (--purge would also remove $DATA_DIR/capynote and $CONFIG_DIR)"
  else
    say "capynote was uninstalled (--purge also removes drafts and settings)"
  fi
  exit 0
fi

drafts=$(find "$DATA_DIR/capynote/drafts" -type f 2>/dev/null | wc -l | tr -d ' ')
if [ "${drafts:-0}" -gt 0 ]; then
  if [ "$DRY_RUN" = 1 ]; then say "would discard $drafts draft file(s)"; else say "discarding $drafts draft file(s)"; fi
fi
remove "$DATA_DIR/capynote" "$CONFIG_DIR"
if [ "$DRY_RUN" = 1 ]; then say "dry run: nothing was removed"; else say "capynote was uninstalled with its drafts and settings"; fi
