#!/bin/sh
# Platform volumes (Railway, Azure Files) are often mounted owned by root.
# Make the storage folder writable, then run AFM Connect as the unprivileged "node" user.
# The folder is worked out the same way as in server/config.ts.
set -e
if [ "$(id -u)" = "0" ]; then
  if [ "${STORAGE_DRIVER:-local}" = "local" ]; then
    if [ -n "$STORAGE_DIR" ]; then
      dir="$STORAGE_DIR"
    elif [ -n "$RAILWAY_VOLUME_MOUNT_PATH" ]; then
      dir="${RAILWAY_VOLUME_MOUNT_PATH%/}/files"
    else
      dir="${DEFAULT_STORAGE_DIR:-/data/files}"
    fi
    mkdir -p "$dir"
    chown -R node:node "$dir" 2>/dev/null || true
  fi
  exec gosu node "$@"
fi
exec "$@"
