#!/bin/sh
# This file also serves as the installed command. The application and its Node
# runtime are replaceable only after the CLI process has exited.
set -eu
umask 077
repo=NotB3NZ/spawn-miso
id=com.misospawn.desktop
fail() { printf 'Miso Spawn: %s\n' "$*" >&2; exit 1; }
[ "$(uname -s)" = Darwin ] || fail "This installer requires macOS."
case "$(uname -m)" in
  arm64) arch=arm64 ;;
  x86_64)
    arch=x64
    if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || :)" = 1 ]; then arch=arm64; fi ;;
  *) fail "Unsupported Mac architecture." ;;
esac

home=$HOME
# A local fixture can isolate the entire installation, including shell startup files.
if [ -n "${MISO_TEST_HOME:-}" ]; then
  case "$MISO_TEST_HOME" in /*) ;; *) fail "The fixture home must be absolute." ;; esac
  [ -n "${MISO_RELEASE_DIR:-}" ] || fail "A local fixture requires MISO_RELEASE_DIR."
  home=$MISO_TEST_HOME
  export MISO_CONFIG_DIR="$home/Library/Application Support/Miso Spawn"
fi
base="$home/.local/share"
root="$base/miso-spawn"
bin="$home/.local/bin"
link="$bin/spawn-miso"
manager="$root/manager.sh"
current="$root/current"
backup="$root/previous"
lock="$base/.miso-install.lock"
config="${MISO_CONFIG_DIR:-$home/Library/Application Support/Miso Spawn}/config.json"
path_line='case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac # com.misospawn.desktop'

owned_link() { [ -L "$link" ] && [ "$(readlink "$link")" = "$manager" ]; }
owned_root() { [ -d "$root" ] && [ ! -L "$root" ] && [ -f "$root/owner" ] && [ "$(cat "$root/owner")" = "$id" ]; }
exists() { [ -e "$1" ] || [ -L "$1" ]; }

action=install
requested=
valid_version() {
  case "$1" in *[!0-9.]*) return 1 ;; esac
  printf '%s\n' "$1" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
}
if [ "${0##*/}" = spawn-miso ]; then
  owned_root && owned_link || fail "This launcher is not registered to Miso Spawn."
  result=0
  MISO_MANAGED=1 "$current/spawn-miso" "$@" || result=$?
  case "$result" in
    70) action=update ;;
    71) action=uninstall ;;
    72) action=purge ;;
    *) exit "$result" ;;
  esac
elif [ "$#" -ne 0 ]; then
  [ "$#" -eq 2 ] && [ "$1" = --version ] || fail "Usage: install.sh [--version vMAJOR.MINOR.PATCH]"
  requested=$2
  [ "$requested" = "v${requested#v}" ] && valid_version "${requested#v}" || fail "Expected a vMAJOR.MINOR.PATCH tag."
fi

download() {
  if [ -n "${MISO_RELEASE_DIR:-}" ]; then
    case "$MISO_RELEASE_DIR" in /*) ;; *) fail "The fixture directory must be absolute." ;; esac
    cp "$MISO_RELEASE_DIR/$1" "$work/$1" || fail "Missing release file $1."
  else
    code=$(curl -sSL --proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 15 \
      --max-time 600 -w '%{http_code}' -o "$work/$1" "$2") || fail "Could not download $1. Check the connection."
    if [ "$code" = 404 ] && [ "$1" = latest.json ] && [ "$action" = update ]; then
      printf 'No stable release is available yet. Keeping Miso Spawn %s.\n' "$existing"
      exit 0
    fi
    [ "$code" = 200 ] || fail "Could not download $1 (HTTP $code). Check the release tag and assets."
  fi
}

newer() {
  awk -v installed="$1" -v latest="$2" 'BEGIN {
    split(installed, a, "."); split(latest, b, ".");
    for (i = 1; i <= 3; i++) if (a[i]+0 != b[i]+0) exit !(a[i]+0 < b[i]+0)
    exit 1
  }'
}

inventory() { (cd "$1" && find . -print | LC_ALL=C sort); }
check_package() {
  [ -d "$1" ] && [ ! -L "$1" ] && [ -f "$1/.miso-files" ] &&
    inventory "$1" | cmp -s - "$1/.miso-files" || fail "Unexpected files in $1. Move unrelated files out before retrying."
}

stage_package() {
  target="darwin-$arch"
  folder="Miso Spawn-$target"
  archive="miso-spawn-$version-$target.zip"
  url="https://github.com/$repo/releases/download/v$version"
  download SHA256SUMS "$url/SHA256SUMS"
  expected=$(awk -v name="$archive" '$2 == name {hash=$1; count++} END {if(count==1) print hash}' "$work/SHA256SUMS")
  printf '%s\n' "$expected" | grep -Eq '^[a-fA-F0-9]{64}$' || fail "Missing or invalid checksum for $archive."
  available=$(df -Pk "$base" | awk 'NR == 2 {print $4}')
  [ "${available:-0}" -ge 786432 ] || fail "Free at least 768 MiB for the archive and staged application."
  download "$archive" "$url/$archive"
  actual=$(shasum -a 256 "$work/$archive" | awk '{print $1}')
  [ "$actual" = "$(printf '%s' "$expected" | tr A-F a-f)" ] || fail "SHA-256 mismatch for $archive."
  # bsdtar's default secure extraction rejects traversal and writes through
  # symlinks. Also require exactly the expected top-level folder.
  tar -tf "$work/$archive" > "$work/entries" || fail "Invalid ZIP archive."
  awk -v prefix="$folder/" '
    index($0,prefix)!=1 || /(^|\/)\.\.?($|\/)/ || /\\/ || /[[:cntrl:]]/ {exit 1}
    END {if(NR==0) exit 1}
  ' "$work/entries" || fail "Unsafe archive paths."
  mkdir "$work/extracted"
  # ditto adds AppleDouble sidecars. They must not become unsealed files
  # inside the signed Electron frameworks.
  tar -xf "$work/$archive" --no-same-owner --exclude '._*' -C "$work/extracted" || fail "Could not extract $archive."
  staged="$work/extracted/$folder"
  [ -d "$staged" ] && [ ! -L "$staged" ] || fail "Missing package directory."
  find "$staged" -type l -print > "$work/links"
  while IFS= read -r item; do
    destination=$(readlink "$item")
    case "/$destination/" in //*|*/../*) fail "Unsafe symbolic link in archive." ;; esac
  done < "$work/links"
  bundle="$staged/Miso Spawn.app"
  [ -x "$staged/spawn-miso" ] && [ -f "$staged/install.sh" ] && [ ! -L "$staged/install.sh" ] ||
    fail "The package is missing its launcher or manager."
  [ "$(plutil -extract CFBundleIdentifier raw -o - "$bundle/Contents/Info.plist")" = "$id" ] ||
    fail "Unexpected application identifier."
  codesign --verify --deep --strict "$bundle" || fail "The application signature did not verify."
  [ "$("$staged/spawn-miso" --version)" = "$version" ] || fail "The application version does not match the release."
  ! exists "$staged/.miso-files" || fail "Unexpected installation manifest."
  : > "$staged/.miso-files"
  inventory "$staged" > "$staged/.miso-files"
}

profile_for_shell() {
  case "${SHELL:-/bin/zsh}" in
    */zsh) printf '%s\n' .zshrc ;;
    */bash)
      for file in .bash_profile .bash_login .profile; do
        if [ -f "$home/$file" ]; then printf '%s\n' "$file"; return; fi
      done
      printf '%s\n' .bash_profile ;;
    *) printf '%s\n' .profile ;;
  esac
}

register() {
  mkdir -p "$bin"
  if ! owned_link; then ln -s "$manager" "$link"; added_link=1; fi
  case ":$PATH:" in *":$bin:"*) return ;; esac
  [ ! -f "$root/profile" ] || return 0
  profile=$(profile_for_shell)
  file="$home/$profile"
  [ ! -L "$file" ] && { [ ! -e "$file" ] || [ -f "$file" ]; } || fail "Cannot safely edit $file."
  if [ -f "$file" ] && grep -Fqx "$path_line" "$file"; then return; fi
  printf '%s\n' "$profile" > "$root/profile"
  added_path=1
  if [ -s "$file" ] && [ "$(tail -c 1 "$file" | wc -l | tr -d ' ')" = 0 ]; then printf '\n' >> "$file"; fi
  printf '%s\n' "$path_line" >> "$file"
}

remove_path() {
  [ -f "$root/profile" ] || return 0
  profile=$(cat "$root/profile")
  case "$profile" in .zshrc|.bash_profile|.bash_login|.profile) ;; *) fail "Invalid shell profile record." ;; esac
  file="$home/$profile"
  if [ -f "$file" ] && [ ! -L "$file" ] && grep -Fqx "$path_line" "$file"; then
    # Remove only the exact owned line, preserving unrelated commands and comments.
    awk -v owned="$path_line" '$0 != owned' "$file" > "$work/profile"
    cat "$work/profile" > "$file"
  fi
  rm -f "$root/profile"
}

stop_if_running() {
  status=$("$current/spawn-miso" status)
  case "$status" in
    "Miso is away.") ;;
    "Miso is roaming."|"Miso is starting.") was_running=1; "$current/spawn-miso" stop ;;
    "Miso is stopping.") "$current/spawn-miso" stop ;;
    *) fail "Could not confirm Miso's current state." ;;
  esac
}

cleanup() {
  result=$?
  # A terminal can close after the success message but before the lock is removed.
  trap '' HUP INT TERM
  trap - EXIT
  set +e
  if [ "$result" -ne 0 ]; then
    if [ "$added_path" = 1 ]; then remove_path; fi
    if [ "$added_link" = 1 ] && owned_link; then rm -f "$link"; fi
    if [ "$swapping" = 1 ] && [ -d "$backup" ]; then
      if [ -d "$current" ]; then
        "$current/spawn-miso" stop >/dev/null
        mv "$current" "$work/failed"
      fi
      mv "$backup" "$current"
      if [ -f "$work/old-manager" ]; then mv "$work/old-manager" "$manager"; fi
    fi
    if [ "$fresh" = 1 ] && owned_root; then
      rm -f "$root/owner" "$manager"
      if [ -d "$current" ]; then mv "$current" "$work/failed"; fi
      rmdir "$root"
    fi
    if [ "$was_running" = 1 ] && [ -x "$current/spawn-miso" ]; then "$current/spawn-miso" start; fi
  fi
  if [ -n "$work" ]; then rm -rf "$work"; fi
  rmdir "$lock"
  exit "$result"
}

mkdir -p "$base"
mkdir "$lock" 2>/dev/null || fail "Another installation is in progress. Check $lock if a previous installer was interrupted."
work= fresh=0 swapping=0 was_running=0 added_link=0 added_path=0
trap cleanup EXIT
trap 'exit 130' HUP INT TERM
work=$(mktemp -d "$base/.miso-stage.XXXXXXXX")
existing=
if exists "$root"; then
  owned_root || fail "Refusing to replace an unrelated directory at $root."
  if ! exists "$current" && [ -d "$backup" ]; then
    check_package "$backup"
    mv "$backup" "$current"
  fi
  check_package "$current"
  ! exists "$backup" || fail "An interrupted update left $backup. Check the installation before retrying."
  [ ! -L "$manager" ] && cmp -s "$current/install.sh" "$manager" || fail "The installed manager has been changed."
  existing=$("$current/spawn-miso" --version)
  valid_version "$existing" || fail "Invalid installed version."
fi
if exists "$link" && { [ -z "$existing" ] || ! owned_link; }; then fail "Another command already uses $link."; fi
if [ "$action" = uninstall ] || [ "$action" = purge ]; then
  [ -n "$existing" ] && owned_link || fail "No managed installation found."
  stop_if_running
  swapping=1
  mv "$current" "$backup"
  remove_path
  rm "$link"
  if [ "$action" = purge ] && [ -f "$config" ]; then rm "$config"; fi
  rm "$manager" "$root/owner"
  mv "$backup" "$work/removed"
  swapping=0
  rmdir "$root" 2>/dev/null || :
  printf 'Miso Spawn uninstalled.\n'
  exit 0
fi
if [ "$action" = install ]; then
  found=$(command -v spawn-miso || :)
  [ -z "$found" ] || [ "$found" = "$link" ] || fail "Another spawn-miso command exists at $found."
fi
endpoint=latest
if [ -n "$requested" ]; then endpoint="tags/$requested"; fi
download latest.json "https://api.github.com/repos/$repo/releases/$endpoint"
[ "$(plutil -extract draft raw -o - "$work/latest.json")" = false ] || fail "Expected a published release."
prerelease=$(plutil -extract prerelease raw -o - "$work/latest.json")
case "$prerelease" in
  true) [ -n "$requested" ] || fail "Expected a stable release. Request a pre-release explicitly with --version." ;;
  false) ;;
  *) fail "Invalid release metadata." ;;
esac
tag=$(plutil -extract tag_name raw -o - "$work/latest.json")
version=${tag#v}
[ "$tag" = "v$version" ] && valid_version "$version" || fail "Invalid release tag."
[ -z "$requested" ] || [ "$tag" = "$requested" ] || fail "The release tag does not match $requested."
if [ -n "$existing" ] && ! newer "$existing" "$version"; then
  register
  printf 'Miso Spawn %s is up to date.\n' "$existing"
else
  stage_package
  if [ -n "$existing" ]; then
    cp -p "$manager" "$work/old-manager"
    stop_if_running
    swapping=1
    mv "$current" "$backup"
  else
    mkdir "$root"
    fresh=1
    printf '%s\n' "$id" > "$root/owner"
  fi
  mv "$staged" "$current"
  cp "$current/install.sh" "$work/manager"
  chmod 700 "$work/manager"
  mv "$work/manager" "$manager"
  register
  [ "$("$link" --version)" = "$version" ] || fail "The registered launcher did not verify."
  if [ "$was_running" = 1 ]; then "$current/spawn-miso" start; fi
  if [ -d "$backup" ]; then mv "$backup" "$work/old"; fi
  swapping=0
  printf 'Installed Miso Spawn %s at %s.\n' "$version" "$root"
fi
case ":$PATH:" in *":$bin:"*) ;; *) printf 'Open a new terminal or run export PATH="$HOME/.local/bin:$PATH" before using spawn-miso.\n' ;; esac
