#!/bin/sh
set -eu

proxy=${PROXY_URL:-http://127.0.0.1:7897}
HTTP_PROXY=$proxy HTTPS_PROXY=$proxy ALL_PROXY=$proxy NO_PROXY=localhost,127.0.0.1,::1
http_proxy=$proxy https_proxy=$proxy all_proxy=$proxy no_proxy=$NO_PROXY
export HTTP_PROXY HTTPS_PROXY ALL_PROXY NO_PROXY http_proxy https_proxy all_proxy no_proxy

if [ "$(uname -s)" = Darwin ]; then
  for app in "${HOME:-}/Applications/Antigravity.app" /Applications/Antigravity.app; do
    [ -d "$app" ] || continue
    bin_name=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist" 2>/dev/null) || bin_name=Antigravity
    case "$bin_name" in ''|*/*) continue ;; esac
    bin="$app/Contents/MacOS/$bin_name"
    if [ -x "$bin" ] && [ -f "$bin" ]; then exec "$bin" "$@"; fi
  done
fi

if command -v antigravity >/dev/null 2>&1; then
  exec antigravity "$@"
fi

for bin in "${HOME:-}/.local/bin/antigravity" /opt/antigravity/antigravity; do
  if [ -x "$bin" ] && [ -f "$bin" ]; then exec "$bin" "$@"; fi
done

printf '%s\n' 'Antigravity not found. Install the desktop app or add its antigravity executable to PATH.' >&2
exit 1
