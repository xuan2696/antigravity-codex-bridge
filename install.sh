#!/bin/sh
set -eu

if ! command -v node >/dev/null 2>&1; then
  printf '%s\n' 'Node.js is required. Install it and make sure node is on PATH.' >&2
  exit 1
fi

script_dir=$(CDPATH='' cd -P "$(dirname "$0")" && pwd -P)
exec node "$script_dir/install.mjs" "$@"
