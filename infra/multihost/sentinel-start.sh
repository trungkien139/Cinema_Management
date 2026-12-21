#!/bin/sh
# Redis Sentinel for the multihost profile (quorum 2 of 3). Announces the Tailscale IP.
set -eu
if [ ! -f /data/sentinel.conf ]; then
  cat > /data/sentinel.conf <<EOF
bind 0.0.0.0
protected-mode no
port 26379
dir /data
sentinel announce-ip ${NODE_IP}
sentinel announce-port 26379
sentinel monitor cinema ${REDIS_BOOTSTRAP_PRIMARY} 16379 2
sentinel down-after-milliseconds cinema 30000
sentinel failover-timeout cinema 60000
sentinel parallel-syncs cinema 1
EOF
fi
exec redis-server /data/sentinel.conf --sentinel
