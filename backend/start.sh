#!/bin/sh
set -eu
if [ "${RENDER:-}" = "true" ]; then
  /migrate offline-release
fi
exec /api "$@"
