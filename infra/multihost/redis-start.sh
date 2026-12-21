#!/bin/sh
# Redis node for the multihost profile. The config is written once; afterwards Sentinel
# rewrites it (replicaof) on failover, so a restart keeps the current topology.
set -eu
if [ ! -f /data/redis.conf ]; then
  cat > /data/redis.conf <<EOF
bind 0.0.0.0
protected-mode no
port 6379
dir /data
appendonly yes
appendfsync everysec
maxmemory 64mb
maxmemory-policy noeviction
replica-announce-ip ${NODE_IP}
replica-announce-port 16379
min-replicas-to-write 1
min-replicas-max-lag 15
EOF
  if [ "${NODE_IP}" != "${REDIS_BOOTSTRAP_PRIMARY}" ]; then
    printf 'replicaof %s 16379\n' "$REDIS_BOOTSTRAP_PRIMARY" >> /data/redis.conf
  fi
fi
exec redis-server /data/redis.conf
