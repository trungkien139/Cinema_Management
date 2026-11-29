#!/bin/sh
# Watch the local edge, not the SQL primary. Never replay HTTP requests here.
set -u
service="${ENTRY_SERVICE:-svc:cinemax}"
interval="${ENTRY_PROBE_INTERVAL_SECONDS:-5}"
url="${ENTRY_HEALTH_URL:-http://haproxy:8080/health}"
if [ "$#" -eq 0 ]; then set -- /usr/local/bin/containerboot; fi
"$@" &
boot_pid=$!

watch_edge() {
  failures=0
  successes=0
  state=unknown
  while kill -0 "$boot_pid" 2>/dev/null; do
    if wget -q -T 3 -O /dev/null "$url"; then
      failures=0
      successes=$((successes + 1))
      if [ "$successes" -ge 2 ] && [ "$state" != advertised ]; then
        if tailscale serve advertise "$service" >/dev/null 2>&1; then
          state=advertised
          echo 'CineMax entry: local web reachable; service advertised.'
        fi
      fi
    else
      successes=0
      failures=$((failures + 1))
      if [ "$failures" -ge 3 ] && [ "$state" != drained ]; then
        if tailscale serve drain "$service" >/dev/null 2>&1; then
          previous_state=$state
          state=drained
          echo 'CineMax entry: local web unreachable; service drained.'
          if [ "$previous_state" = advertised ]; then
            # Drain alone preserves old HTTP/2/keepalive connections. Close
            # this daemon once so clients reconnect through a surviving host.
            # On restart an unhealthy edge stays drained, without a loop.
            echo 'CineMax entry: closing old connections before restart.'
            kill "$boot_pid" 2>/dev/null || true
            return
          fi
        fi
      fi
    fi
    sleep "$interval"
  done
}
watch_edge &
watch_pid=$!
stop_entry() {
  trap '' TERM INT
  kill "$watch_pid" 2>/dev/null || true
  tailscale serve drain "$service" >/dev/null 2>&1 || true
  kill "$boot_pid" 2>/dev/null || true
}
trap stop_entry TERM INT
result=0
wait "$boot_pid" || result=$?
kill "$watch_pid" 2>/dev/null || true
wait "$boot_pid" 2>/dev/null || true
exit "$result"
