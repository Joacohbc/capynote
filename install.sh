#!/bin/sh
# Installs (or updates) capynote from the GitHub releases:
#
#   curl -fsSL https://raw.githubusercontent.com/Joacohbc/capynote/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/Joacohbc/capynote/main/install.sh | sh -s -- --check
#
# --check only reports dependencies. A missing system library stops the install before anything
# is replaced (CAPYNOTE_SKIP_DEPS=1 installs anyway); recommended programs only warn.
# The script never runs sudo: it prints the command that installs what is missing.
# A private fork can authenticate with a logged-in `gh` or GITHUB_TOKEN.
#
# Environment: CAPYNOTE_VERSION (e.g. v0.2.0; default latest), CAPYNOTE_BIN_DIR (default
# ~/.local/bin), CAPYNOTE_SKIP_DEPS=1. Remove capynote with uninstall.sh (copied to
# ~/.local/share/capynote/).
set -eu

REPO="Joacohbc/capynote"
BIN_DIR="${CAPYNOTE_BIN_DIR:-$HOME/.local/bin}"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"
VERSION="${CAPYNOTE_VERSION:-latest}"

# Libraries capynote cannot start without; the WebKitGTK package pulls in all of them.
CORE_LIBS="libwebkit2gtk-4.1.so.0 libjavascriptcoregtk-4.1.so.0 libgtk-3.so.0 libsoup-3.0.so.0"

# program|package|what stops working without it
RECOMMENDED="curl|curl|automatic updates
xdg-open|xdg-utils|opening links"

say() { printf 'capynote: %s\n' "$*"; }
die() { printf 'capynote: error: %s\n' "$*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

usage() {
  cat <<'EOF'
Usage: install.sh [--check]

Installs or updates capynote from the GitHub releases (Linux x86_64).

  --check    only check required tools, system libraries and recommended programs
  -h, --help show this help

Environment:
  CAPYNOTE_VERSION       release tag to install (default: latest)
  CAPYNOTE_BIN_DIR       install directory (default: ~/.local/bin)
  CAPYNOTE_SKIP_DEPS=1   install even if required system libraries are missing
  GITHUB_TOKEN           token for private forks or rate-limited API requests
EOF
}

CHECK_ONLY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --check) CHECK_ONLY=1 ;;
    -h | --help) usage; exit 0 ;;
    *) die "unknown option $1 (use --check, -h or --help)" ;;
  esac
  shift
done

# apt, dnf, pacman or empty, from /etc/os-release.
package_manager() {
  ids=$( (. /etc/os-release 2>/dev/null && echo "${ID:-} ${ID_LIKE:-}") || true)
  case " $ids " in
    *" debian "* | *" ubuntu "*) echo apt ;;
    *" fedora "* | *" rhel "*) echo dnf ;;
    *" arch "*) echo pacman ;;
  esac
}

install_hint() {
  case "$(package_manager)" in
    apt) echo "sudo apt install $*" ;;
    dnf) echo "sudo dnf install $*" ;;
    pacman) echo "sudo pacman -S $*" ;;
    *) echo "install with your package manager: $*" ;;
  esac
}

webkit_package() {
  case "$(package_manager)" in
    apt) echo libwebkit2gtk-4.1-0 ;;
    dnf) echo webkit2gtk4.1 ;;
    pacman) echo webkit2gtk-4.1 ;;
    *) echo "WebKitGTK 4.1" ;;
  esac
}

ld_cache() {
  for ldconfig in ldconfig /sbin/ldconfig /usr/sbin/ldconfig; do
    "$ldconfig" -p 2>/dev/null && return
  done
}

# Prints the libraries a binary cannot load (ldd); without a binary or ldd, checks CORE_LIBS.
missing_libs() {
  if [ -n "${1:-}" ] && has ldd; then
    ldd "$1" 2>/dev/null | awk '/not found/ { print $1 }'
    return
  fi
  cache=$(ld_cache)
  [ -n "$cache" ] || return 0
  for lib in $CORE_LIBS; do
    printf '%s\n' "$cache" | grep -q "$lib" || echo "$lib"
  done
}

report_libs() {
  say "missing system libraries: $(echo $1)"
  say "  $(install_hint "$(webkit_package)")"
}

# Prints "program|package|purpose" for each missing program of a list.
missing_programs() {
  printf '%s\n' "$1" | while IFS='|' read -r program second third; do
    has "$program" && continue
    if [ -n "$third" ]; then echo "$program|$second|$third"; else echo "$program||$second"; fi
  done
}

report_programs() {
  label=$1 missing=$2
  [ -n "$missing" ] || return 0
  say "$label:"
  printf '%s\n' "$missing" | while IFS='|' read -r program package purpose; do
    say "  $program — $purpose"
  done
  packages=$(printf '%s\n' "$missing" | cut -d'|' -f2 | grep -v '^$' | tr '\n' ' ')
  [ -z "$packages" ] || say "  $(install_hint $packages)"
}

report_recommended() {
  report_programs "recommended programs not found" "$(missing_programs "$RECOMMENDED")"
}

download_tools_missing() {
  for tool in tar sha256sum; do has "$tool" || echo "$tool"; done
  if ! has curl && ! has gh; then echo "curl"; fi
}

[ "$(uname -s)" = Linux ] || die "only Linux is supported"
ARCH=$(uname -m)
[ "$ARCH" = x86_64 ] || die "only x86_64 builds are published (this is $ARCH)"

if [ "$CHECK_ONLY" = 1 ]; then
  tools=$(download_tools_missing)
  installed=""; [ -x "$BIN_DIR/capynote" ] && installed="$BIN_DIR/capynote"
  libs=$(missing_libs "$installed")
  [ -z "$tools" ] || say "missing programs to install: $(echo $tools)"
  [ -z "$libs" ] || report_libs "$libs"
  report_recommended
  [ -z "$tools$libs" ] || exit 1
  say "all required dependencies are present"
  exit 0
fi

tools=$(download_tools_missing)
[ -z "$tools" ] || die "missing programs to install: $(echo $tools) — $(install_hint $tools)"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT INT TERM

# Downloads the release's .tar.gz and .sha256 into $TMP, with gh or the REST API.
download() {
  if [ -z "${GITHUB_TOKEN:-}" ] && has gh && gh auth status >/dev/null 2>&1; then
    tag=""; [ "$VERSION" = latest ] || tag="$VERSION"
    gh release download $tag --repo "$REPO" --pattern "capynote-[0-9]*-linux-$ARCH.tar.gz*" --dir "$TMP" \
      || die "gh could not download release ${tag:-latest}"
    return
  fi
  has curl || die "curl is required"
  auth=""; [ -n "${GITHUB_TOKEN:-}" ] && auth="Authorization: Bearer $GITHUB_TOKEN"
  api="https://api.github.com/repos/$REPO/releases/latest"
  [ "$VERSION" = latest ] || api="https://api.github.com/repos/$REPO/releases/tags/$VERSION"
  curl -fsSL ${auth:+-H "$auth"} -H "Accept: application/vnd.github+json" "$api" -o "$TMP/release.json" \
    || die "cannot read release $VERSION (no such release, or a private fork without GITHUB_TOKEN)"
  # Pairs each asset's API url with the name that follows it in the same asset (the API url
  # serves the file with the token too), then keeps the wanted archive and its checksum only.
  tr ',' '\n' <"$TMP/release.json" \
    | sed -n -e 's/.*"url": *"\(https:[^"]*\/assets\/[0-9]*\)".*/U \1/p' -e 's/.*"name": *"\([^"]*\)".*/N \1/p' \
    | awk '$1 == "U" { u = $2 } $1 == "N" && u != "" { print u "\t" $2; u = "" }' \
    | grep -E "$(printf '\t')capynote-[0-9][^$(printf '\t')]*-linux-$ARCH\.tar\.gz(\.sha256)?\$" >"$TMP/assets" || true
  [ -s "$TMP/assets" ] || die "release $VERSION has no linux-$ARCH build"
  while IFS="$(printf '\t')" read -r url name; do
    curl -fsSL ${auth:+-H "$auth"} -H "Accept: application/octet-stream" "$url" -o "$TMP/$name" \
      || die "download of $name failed"
  done <"$TMP/assets"
}

say "downloading $VERSION…"
download
archive=$(ls "$TMP"/capynote-[0-9]*-linux-$ARCH.tar.gz 2>/dev/null | head -n1)
[ -n "$archive" ] || die "archive not found in the release"
(cd "$TMP" && sha256sum -c "$(basename "$archive").sha256" >/dev/null) || die "checksum mismatch"
tar -xzf "$archive" -C "$TMP"
src="${archive%.tar.gz}"
[ -x "$src/capynote" ] || die "archive has no capynote binary"

# Checked on the downloaded binary before touching the installed one.
libs=$(missing_libs "$src/capynote")
if [ -n "$libs" ]; then
  report_libs "$libs"
  [ "${CAPYNOTE_SKIP_DEPS:-}" = 1 ] || die "capynote cannot start without them; nothing was installed (CAPYNOTE_SKIP_DEPS=1 installs anyway)"
  say "CAPYNOTE_SKIP_DEPS=1: installing anyway"
fi

# Replace by rename: a running capynote keeps its old file and picks the new one on restart.
mkdir -p "$BIN_DIR"
install -m 755 "$src/capynote" "$BIN_DIR/.capynote.new"
mv -f "$BIN_DIR/.capynote.new" "$BIN_DIR/capynote"

# Icon in every size the archive has so menus, the panel and alt-tab all find it.
icons="$DATA_DIR/icons/hicolor"
if [ -d "$src/icons" ]; then
  mkdir -p "$icons"
  for png in "$src"/icons/*x*.png; do
    [ -f "$png" ] || continue
    size=$(basename "$png" .png)
    mkdir -p "$icons/$size/apps" && cp "$png" "$icons/$size/apps/capynote.png"
  done
  touch "$icons" 2>/dev/null || true
  has gtk-update-icon-cache && gtk-update-icon-cache -f -t -q "$icons" >/dev/null 2>&1 || true
fi

mkdir -p "$DATA_DIR/applications"
cat >"$DATA_DIR/applications/capynote.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=capynote
Comment=Editor de notas .capynote
Exec=$BIN_DIR/capynote %f
Icon=capynote
Terminal=false
MimeType=application/x-capynote;
Categories=Office;Utility;TextEditor;
StartupWMClass=capynote
DESKTOP
has update-desktop-database && update-desktop-database "$DATA_DIR/applications" >/dev/null 2>&1 || true

mkdir -p "$DATA_DIR/mime/packages"
cat >"$DATA_DIR/mime/packages/capynote.xml" <<'MIME'
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="application/x-capynote">
    <comment>Nota de capynote</comment>
    <glob pattern="*.capynote"/>
  </mime-type>
</mime-info>
MIME
has update-mime-database && update-mime-database "$DATA_DIR/mime" >/dev/null 2>&1 || true

# Releases before uninstall.sh was packaged simply lack it.
if [ -f "$src/uninstall.sh" ]; then
  mkdir -p "$DATA_DIR/capynote"
  install -m 755 "$src/uninstall.sh" "$DATA_DIR/capynote/uninstall.sh"
fi

say "installed $(basename "$src") in $BIN_DIR"
case ":${PATH:-}:" in *":$BIN_DIR:"*) ;; *) say "add $BIN_DIR to your PATH" ;; esac
report_recommended
if has pgrep && pgrep -x capynote >/dev/null 2>&1; then
  say "capynote is running the previous version; restart it to use the new one"
fi
