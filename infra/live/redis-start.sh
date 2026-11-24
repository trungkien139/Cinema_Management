#!/bin/sh
set -eu
if [ ! -f /data/redis.conf ]; then
  cat > /data/redis.conf <<EOF
bind 0.0.0.0
protected-mode no
dir /data
appendonly yes
appendfsync everysec
maxmemory 64mb
maxmemory-policy noeviction
replica-announce-ip ${REDIS_NODE}
replica-announce-port 6379
EOF
  if [ -n "${REDIS_INITIAL_PRIMARY:-}" ]; then
    printf 'replicaof %s 6379\n' "$REDIS_INITIAL_PRIMARY" >> /data/redis.conf
  fi
fi
exec redis-server /data/redis.conf
