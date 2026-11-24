#!/bin/sh
set -eu
if [ ! -f /data/sentinel.conf ]; then
  cat > /data/sentinel.conf <<EOF
bind 0.0.0.0
protected-mode no
port 26379
dir /data
sentinel resolve-hostnames yes
sentinel announce-hostnames yes
sentinel announce-ip ${SENTINEL_NODE}
sentinel monitor cinema redis-a 6379 2
sentinel down-after-milliseconds cinema 5000
sentinel failover-timeout cinema 30000
sentinel parallel-syncs cinema 1
EOF
fi
exec redis-server /data/sentinel.conf --sentinel
