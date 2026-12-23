#!/bin/sh
# Installs (or updates) carpinote from the GitHub releases:
#
#   curl -fsSL https://raw.githubusercontent.com/Joacohbc/carpinote/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/Joacohbc/carpinote/main/install.sh | sh -s -- --check
#
# --check only reports dependencies. Missing required download tools stop the install before
# anything is replaced; recommended programs and FUSE 2 only warn.
# The script never runs sudo: it prints the command that installs what is missing.
# A private fork can authenticate with a logged-in `gh` or GITHUB_TOKEN.
#
# Environment: CARPINOTE_VERSION (e.g. v0.2.0; default latest), CARPINOTE_BIN_DIR (default
# ~/.local/bin). Remove carpinote with uninstall.sh (saved to ~/.local/share/carpinote/).
set -eu

REPO="Joacohbc/carpinote"
BIN_DIR="${CARPINOTE_BIN_DIR:-$HOME/.local/bin}"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"
VERSION="${CARPINOTE_VERSION:-latest}"

# program|package|what stops working without it
RECOMMENDED="curl|curl|automatic updates
xdg-open|xdg-utils|opening links"

say() { printf 'carpinote: %s\n' "$*"; }
die() { printf 'carpinote: error: %s\n' "$*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

usage() {
  cat <<'EOF'
Usage: install.sh [--check]

Installs or updates carpinote from the GitHub releases (Linux x86_64 AppImage).

  --check    only check required tools, FUSE 2 and recommended programs
  -h, --help show this help

Environment:
  CARPINOTE_VERSION       release tag to install (default: latest)
  CARPINOTE_BIN_DIR       install directory (default: ~/.local/bin)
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

ld_cache() {
  for ldconfig in ldconfig /sbin/ldconfig /usr/sbin/ldconfig; do
    "$ldconfig" -p 2>/dev/null && return 0
  done
  return 0
}

# AppImages need FUSE 2 to mount themselves; without it they can still run extracted.
fuse2_missing() {
  cache=$(ld_cache)
  [ -n "$cache" ] || return 1
  printf '%s\n' "$cache" | grep -q 'libfuse\.so\.2' && return 1
  return 0
}

report_fuse() {
  fuse2_missing || return 0
  say "FUSE 2 (libfuse.so.2) not found; AppImages may need it:"
  case "$(package_manager)" in
    apt) say "  sudo apt install libfuse2t64 (or libfuse2 on older releases)" ;;
    dnf) say "  sudo dnf install fuse-libs" ;;
    pacman) say "  sudo pacman -S fuse2" ;;
    *) say "  install libfuse2 with your package manager" ;;
  esac
  say "  or run carpinote with APPIMAGE_EXTRACT_AND_RUN=1"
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
  has sha256sum || echo "sha256sum"
  if ! has curl && ! has gh; then echo "curl"; fi
}

[ "$(uname -s)" = Linux ] || die "only Linux is supported"
ARCH=$(uname -m)
[ "$ARCH" = x86_64 ] || die "only x86_64 builds are published (this is $ARCH)"

if [ "$CHECK_ONLY" = 1 ]; then
  tools=$(download_tools_missing)
  [ -z "$tools" ] || say "missing programs to install: $(echo $tools)"
  report_recommended
  report_fuse
  [ -z "$tools" ] || exit 1
  say "all required dependencies are present"
  exit 0
fi

tools=$(download_tools_missing)
[ -z "$tools" ] || die "missing programs to install: $(echo $tools) — $(install_hint $tools)"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT INT TERM

# Downloads the release's AppImage and .sha256 into $TMP, with gh or the REST API.
download() {
  if [ -z "${GITHUB_TOKEN:-}" ] && has gh && gh auth status >/dev/null 2>&1; then
    tag=""; [ "$VERSION" = latest ] || tag="$VERSION"
    gh release download $tag --repo "$REPO" --pattern "carpinote-[0-9]*-linux-$ARCH.AppImage*" --dir "$TMP" \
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
  # serves the file with the token too), then keeps the wanted AppImage and its checksum only.
  tr ',' '\n' <"$TMP/release.json" \
    | sed -n -e 's/.*"url": *"\(https:[^"]*\/assets\/[0-9]*\)".*/U \1/p' -e 's/.*"name": *"\([^"]*\)".*/N \1/p' \
    | awk '$1 == "U" { u = $2 } $1 == "N" && u != "" { print u "\t" $2; u = "" }' \
    | grep -E "$(printf '\t')carpinote-[0-9][^$(printf '\t')]*-linux-$ARCH\.AppImage(\.sha256)?\$" >"$TMP/assets" || true
  [ -s "$TMP/assets" ] || die "release $VERSION has no linux-$ARCH build"
  while IFS="$(printf '\t')" read -r url name; do
    curl -fsSL ${auth:+-H "$auth"} -H "Accept: application/octet-stream" "$url" -o "$TMP/$name" \
      || die "download of $name failed"
  done <"$TMP/assets"
}

say "downloading $VERSION…"
download
appimage=$(ls "$TMP"/carpinote-[0-9]*-linux-$ARCH.AppImage 2>/dev/null | head -n1)
[ -n "$appimage" ] || die "AppImage not found in the release"
(cd "$TMP" && sha256sum -c "$(basename "$appimage").sha256" >/dev/null) || die "checksum mismatch"
chmod +x "$appimage"

# Replace by rename: a running carpinote keeps its old file and picks the new one on restart.
mkdir -p "$BIN_DIR"
install -m 755 "$appimage" "$BIN_DIR/.carpinote.new"
mv -f "$BIN_DIR/.carpinote.new" "$BIN_DIR/carpinote"

# Extract the AppImage icons so menus, the panel and alt-tab all find them.
icons="$DATA_DIR/icons/hicolor"
(cd "$TMP" && "$appimage" --appimage-extract 'usr/share/icons/hicolor/*' >/dev/null 2>&1 || true)
extracted="$TMP/squashfs-root/usr/share/icons/hicolor"
if [ -d "$extracted" ]; then
  mkdir -p "$icons"
  find "$extracted" -type f -name '*.png' | while IFS= read -r png; do
    size=$(basename "$(dirname "$(dirname "$png")")")
    size=${size%@*}
    mkdir -p "$icons/$size/apps"
    cp "$png" "$icons/$size/apps/carpinote.png"
  done
  touch "$icons" 2>/dev/null || true
  has gtk-update-icon-cache && gtk-update-icon-cache -f -t -q "$icons" >/dev/null 2>&1 || true
fi

# Desktops such as Cinnamon do not resolve theme icons without index.theme; use the PNG path.
icon_entry=carpinote
for candidate in 256x256 512x512 128x128 64x64 48x48 32x32; do
  if [ -f "$icons/$candidate/apps/carpinote.png" ]; then
    icon_entry="$icons/$candidate/apps/carpinote.png"
    break
  fi
done

# Until v0.1.15 the app was called capynote: remove what that installer left. The app moves the
# drafts and settings by itself the first time it runs.
rm -f "$BIN_DIR/capynote" "$BIN_DIR/.capynote.new" "$DATA_DIR/applications/capynote.desktop" \
  "$DATA_DIR/mime/packages/capynote.xml" "$DATA_DIR"/icons/hicolor/*/apps/capynote.png \
  "$DATA_DIR/capynote/uninstall.sh"

mkdir -p "$DATA_DIR/applications"
cat >"$DATA_DIR/applications/carpinote.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=carpinote
Comment=Editor de notas .carpi
Exec=$BIN_DIR/carpinote %f
Icon=$icon_entry
Terminal=false
MimeType=application/x-carpinote;
Categories=Office;Utility;TextEditor;
StartupWMClass=carpinote
DESKTOP
has update-desktop-database && update-desktop-database "$DATA_DIR/applications" >/dev/null 2>&1 || true

mkdir -p "$DATA_DIR/mime/packages"
cat >"$DATA_DIR/mime/packages/carpinote.xml" <<'MIME'
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="application/x-carpinote">
    <comment>Nota de carpinote</comment>
    <glob pattern="*.carpi"/>
    <glob pattern="*.capynote"/>
  </mime-type>
</mime-info>
MIME
has update-mime-database && update-mime-database "$DATA_DIR/mime" >/dev/null 2>&1 || true

# Best effort: the latest uninstall.sh from the repository.
if has curl; then
  mkdir -p "$DATA_DIR/carpinote"
  if curl -fsSL "https://raw.githubusercontent.com/$REPO/main/uninstall.sh" \
    -o "$DATA_DIR/carpinote/.uninstall.sh.new" 2>/dev/null; then
    chmod 755 "$DATA_DIR/carpinote/.uninstall.sh.new"
    mv -f "$DATA_DIR/carpinote/.uninstall.sh.new" "$DATA_DIR/carpinote/uninstall.sh"
  else
    rm -f "$DATA_DIR/carpinote/.uninstall.sh.new"
  fi
fi

say "installed $(basename "$appimage") in $BIN_DIR"
case ":${PATH:-}:" in *":$BIN_DIR:"*) ;; *) say "add $BIN_DIR to your PATH" ;; esac
report_recommended
report_fuse
if has pgrep && { pgrep -x carpinote || pgrep -x capynote; } >/dev/null 2>&1; then
  say "carpinote is running the previous version; restart it to use the new one"
fi
