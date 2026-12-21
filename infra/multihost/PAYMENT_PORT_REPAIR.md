# Payment C: Windows bind error and scoped port repair

Verified on 02/12/2026 (Vietnam time). Windows C rejected port 14004 even for a native .NET TCP listener. Port 24004 passed the native bind test. This was a host binding failure; the Payment process could still respond through Docker networking.

Current routes:

| Component | Route |
|---|---|
| Payment C process | container port 4004 |
| Windows C published port | 24004 → 4004 |
| Gateway A/B/C | C:24004 (B syntax check/reload confirmed by the user) |
| Legacy compatibility endpoint | C:14004 → native Tailscale Serve → 127.0.0.1:24004 |
| Monitoring on A | C:24004 for metrics/live/ready |

The compatibility listener does not create another app instance. It remains private in the tailnet. Gateway B has now been updated. The compatibility listener is retained for older tools; the current routing probe explicitly checks it.

## Repair tooling

Keep `repair-payment-port.ps1` and `repair-payment-port.js` together on Windows C. Run in Administrator PowerShell:

```powershell
.\repair-payment-port.ps1 -HostPort 24004
```

The helper snapshots the existing container in private Docker volume `cinemax-port-repair-backups`, pins its exact image, retains environment/command/networks/mounts and changes only the Payment publish mapping. It verifies local health and the Windows published port before removing the old stopped container. It saves the Windows source configuration before updating `.env`, Compose, firewall and the C gateway. Backups of source files are under the current Windows user's `LOCALAPPDATA\CineMax` folder.

B completed the gateway-only update with this command:

```powershell
.\repair-payment-port.ps1 -GatewayOnly -HostPort 24004
```

The compatibility forward was enabled separately on native Tailscale on C:

```powershell
tailscale serve --bg --tcp=14004 tcp://127.0.0.1:24004
tailscale serve status
```

Before retiring compatibility in the future, update old-port callers and the probe which currently includes the legacy endpoint. Remove only that forward with:

```powershell
tailscale serve --tcp=14004 off
```

This configuration does not use Funnel or change the shared web service URL. Do not reset all Serve settings to remove one port.

## Verification

From Mac A while A/B Payment are stopped:

```sh
node backend/scripts/verify-payment-routing.js
```

All five checks must return HTTP200 and `payment-c`. The probe performs readiness and read-only owner-state requests. It does not initiate payments.

Evidence: `docs/verification/demo-manual/payment-routing-latest.json` and `kb23-flow-20261202.json`. The shared-URL mock flow reached BOOKED/PAID with one payment, then cancelled/refunded and disabled its fixture account. The first IP-A attempt is retained: its HTTP business flow succeeded but a harness assertion used lowercase `mock` instead of stored `MOCK`.

A/B Payment states were left unchanged for the user's ongoing demo. Restore them from Portainer after finishing the scenario. No databases, credentials or quorum settings were changed.

An optional full mock flow can be repeated after a fresh routing probe:

```sh
node backend/scripts/verify-payment-routing.js
MULTIHOST_SMOKE_FIXTURE_ACCOUNT=true NODE_TLS_REJECT_UNAUTHORIZED=1 node backend/scripts/verify-payment-c-ha.js
```

This creates a disposable customer, confirms one mock payment, cancels/refunds the fixture, and disables that account. It retains audit data; it is not a way to leave a paid sample on the customer UI. It does not change existing customer credentials or use a production payment provider. Full-flow results are saved to `payment-c-ha-latest.json` and a unique run file.
