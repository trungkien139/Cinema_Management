"""Local Docker paths with the existing three remote HA gateways as fallbacks."""
from pathlib import Path
import ipaddress
values=dict(line.split('=',1) for line in (Path(__file__).resolve().parent/'.env').read_text().splitlines() if '=' in line and line.split('=',1)[0] in ('IP_A','IP_B','IP_C'))
HOSTS=[str(ipaddress.IPv4Address(values['IP_'+node].strip().strip('\"').strip("'"))) for node in 'ABC']
DB_HOSTS='haproxy:6432,'+','.join(ip+':6432' for ip in HOSTS)
HTTP_HOSTS='gateway:8081,'+','.join(ip+':18082' for ip in HOSTS)

def app_overrides():
    return {**{name+'_SERVICE_BASE_URL':'http://gateway:8081' for name in ['CATALOG','SEAT','BOOKING','PAYMENT','NOTIFICATION']},
            'INTERNAL_HTTP_FAILOVER_HOSTS':HTTP_HOSTS,'DATABASE_FAILOVER_HOSTS':DB_HOSTS,'DB_IDLE_TIMEOUT_MS':'30000'}

def env_overrides():
    return {'INTERNAL_API_PRIMARY':'gateway:8081','INTERNAL_API_HOSTS':HTTP_HOSTS,'DB_PROXY_HOSTS':DB_HOSTS}
