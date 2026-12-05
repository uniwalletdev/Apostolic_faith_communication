#!/bin/sh
# Platform volumes (Railway, Azure Files) are often mounted owned by root.
# Make the storage folder writable, then run AFM Connect as the unprivileged "node" user.
set -e
if [ "$(id -u)" = "0" ]; then
  if [ "${STORAGE_DRIVER:-local}" = "local" ]; then
    mkdir -p "${STORAGE_DIR:-/data/files}"
    chown -R node:node "${STORAGE_DIR:-/data/files}" 2>/dev/null || true
  fi
  exec gosu node "$@"
fi
exec "$@"
