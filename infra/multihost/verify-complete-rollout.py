"""Read-only acceptance of native applications, SMTP auth and PG replication.

Does not send email, create fixtures, stop containers or change the cluster.
Credentials come from the Portainer process environment; evidence is redacted.
"""
from datetime import datetime, timezone
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import urllib.request
from portainer_control import Portainer
from published_ports import published_port

ROOT = Path(__file__).resolve().parents[2]
NODES = {'a': (3, '100.90.1.98'), 'b': (5, '100.89.119.61'), 'c': (4, '100.93.150.22')}
PORTS = {'catalog': 14006, 'seat': 14001, 'booking': 14003, 'payment': 14004, 'notification': 14005}


def run():
    client = Portainer()
    port_config = dict(line.split("=",1) for line in (ROOT/"infra/multihost/.env").read_text().splitlines() if "=" in line and not line.lstrip().startswith("#"))
    configured=os.environ.get('COMPLETE_ACCEPTANCE_IMAGE_RECEIPT')
    if configured:
        manifest=json.loads((ROOT/configured).read_text())
    else:
        active=next(line.split('=',1)[1].strip() for line in (ROOT/'infra/multihost/.env').read_text().splitlines() if line.startswith('BACKEND_IMAGE='))
        manifests=[json.loads(path.read_text()) for path in (ROOT/'docs/verification').rglob('*image*.json')]
        manifest=next(item for item in manifests if item.get('image')==active and item.get('sourceHashes'))
    expected=manifest['sourceHashes']
    assert all(hashlib.sha256((ROOT / 'backend' / name).read_bytes()).hexdigest() == digest for name, digest in expected.items())
    hash_js = 'const f=require("fs"),c=require("crypto");console.log(JSON.stringify(Object.fromEntries(' + json.dumps(list(expected)) + '.map(p=>[p,c.createHash("sha256").update(f.readFileSync("/app/"+p)).digest("hex")]))))'
    expected_web = hashlib.sha256((ROOT / 'frontend/web/dist/index.html').read_bytes()).hexdigest()

    def verify_node(item):
        node, (endpoint, ip) = item
        rows = {c['Labels'].get('com.docker.compose.service'): c for c in client.containers(endpoint, 'cinema-lan-' + node)}
        result = {'node': node, 'apps': []}
        for service, port in PORTS.items():
            actual = client.inspect(endpoint, rows[service]['Id'])
            values = dict(v.split('=', 1) for v in actual['Config']['Env'] if '=' in v)
            image = client.docker(endpoint, 'GET', '/images/' + actual['Image'] + '/json')
            assert image['Architecture'] == ('arm64' if node == 'a' else 'amd64')
            assert values['INDEPENDENT_DATABASES'] == 'true'
            assert values['DATABASE_URL'].split('?', 1)[0].endswith('/cinema_' + service)
            assert values['PAYMENT_PROVIDER'] == 'mock' and values['ALLOW_MOCK_PAYMENTS'] == 'true'
            assert json.loads(client.exec(endpoint, actual['Id'], ['node', '-e', hash_js])) == expected
            with urllib.request.urlopen(f'http://{ip}:{published_port(port_config,node,service)}/ready', timeout=10) as response:
                assert response.status == 200
            app = {'service': service, 'readyHTTP': 200, 'nativeArchitecture': image['Architecture'], 'sourceHashesMatched': len(expected), 'database': 'cinema_' + service, 'paymentProvider': 'mock'}
            if service in ('booking', 'notification'):
                folder = 'booking-order' if service == 'booking' else 'notification'
                script = "const e=require('./services/" + folder + "/src/config/env');const t=require('./shared/smtp').createSmtpTransport(e);t.verify().then(()=>console.log(JSON.stringify({authenticated:true,displayNameCineMax:e.smtpFrom.startsWith('CineMax <')}))).catch(e=>console.log(JSON.stringify({authenticated:false,errorCode:e.code||'SMTP_UNAVAILABLE'}))).finally(()=>t.close())"
                for attempt in range(2):
                    app['smtp'] = json.loads(client.exec(endpoint, actual['Id'], ['node', '-e', script]))
                    if app['smtp'].get('authenticated'): break
                assert app['smtp'].get('authenticated') and app['smtp'].get('displayNameCineMax')
            result['apps'].append(app)
        with urllib.request.urlopen(f'http://{ip}:5174/', timeout=10) as response:
            assert hashlib.sha256(response.read()).hexdigest() == expected_web
        result['frontendMatches'] = True
        with urllib.request.urlopen(f'http://{ip}:18080/patroni', timeout=10) as response:
            data = json.load(response)
        result['postgres'] = {key: data.get(key) for key in ('role', 'state', 'timeline', 'xlog')}
        if data.get('state') == 'running':
            # Compare retained, authorized sample bookings on every physical replica.
            script = """import psycopg2,json
c=psycopg2.connect(host='/tmp',user='postgres',dbname='cinema_booking');q=c.cursor()
q.execute(\"SELECT booking_id,booking_status,payment_status FROM booking.bookings WHERE request_key LIKE 'admin-sample-2026-11-30-%' ORDER BY request_key\")
bookings=q.fetchall();ids=[x[0] for x in bookings]
q.execute(\"SELECT unnest(hold_ids) FROM booking.bookings WHERE booking_id=ANY(%s)\",[ids]);holds=[x[0] for x in q.fetchall()];c.close()
result={'bookings':bookings,'databases':{}}
for domain,sql,params in [
 ('catalog','SELECT COUNT(*) FROM catalog.movies',[]),
 ('seat','SELECT status,COUNT(*) FROM seat.seat_holds WHERE hold_id=ANY(%s) GROUP BY status',[holds]),
 ('payment','SELECT booking_id,status FROM payment.payments WHERE booking_id=ANY(%s) ORDER BY booking_id',[ids]),
 ('notification','SELECT booking_id,status,COUNT(*) FROM notification.notifications WHERE booking_id=ANY(%s) GROUP BY booking_id,status ORDER BY booking_id,status',[ids])]:
 c=psycopg2.connect(host='/tmp',user='postgres',dbname='cinema_'+domain);q=c.cursor();q.execute(sql,params);result['databases'][domain]=q.fetchall();c.close()
print(json.dumps(result))
"""
            data = json.loads(client.exec(endpoint, rows['pg']['Id'], ['python3', '-c', script]))
            result['replicatedSamples'] = data['bookings']
            result['domainData'] = data['databases']
            if result['postgres']['role'] == 'primary':
                script = """import psycopg2,json
c=psycopg2.connect(host='/tmp',user='postgres',dbname='postgres');q=c.cursor()
q.execute('SELECT application_name,state,sync_state,pg_wal_lsn_diff(pg_current_wal_lsn(),replay_lsn)::text FROM pg_stat_replication ORDER BY application_name')
print(json.dumps(q.fetchall()))
"""
                result['replication'] = json.loads(client.exec(endpoint, rows['pg']['Id'], ['python3', '-c', script]))
        return result

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        nodes = list(pool.map(verify_node, NODES.items()))
    reference = next(n['replicatedSamples'] for n in nodes if n['postgres']['role'] == 'primary')
    assert len(reference) == 3 and all(row[1:] == ['BOOKED', 'PAID'] for row in reference)
    primary = next(n for n in nodes if n['postgres']['role'] == 'primary')
    assert len(primary['domainData']['payment']) == 3
    assert all(row[1] == 'PAID' for row in primary['domainData']['payment'])
    assert primary['domainData']['seat'] == [['CONFIRMED', 3]]
    assert len([row for row in primary['domainData']['notification'] if row[1] == 'SENT']) == 3
    streams = primary.get('replication', [])
    postgres_ready = (len(streams) == 2 and all(row[1] == 'streaming' for row in streams) and any(row[2] == 'sync' for row in streams)
                      and all(n['postgres']['state'] == 'running' and n.get('replicatedSamples') == reference and n.get('domainData') == primary['domainData'] for n in nodes))
    report = {'checkedAt': datetime.now(timezone.utc).isoformat(), 'applicationsAccepted': True, 'readyApps': 15, 'smtpAuthenticated': 6, 'emailSentByThisCheck': False, 'postgresAllReplicasRunningAndSamplesMatch': postgres_ready, 'nodes': nodes}
    target = ROOT / os.environ.get('COMPLETE_ACCEPTANCE_RECEIPT','docs/verification/admin-mail-fix/acceptance.json')
    target.write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({key: value for key, value in report.items() if key != 'nodes'}))
    return 0 if postgres_ready else 2


if __name__ == '__main__':
    raise SystemExit(run())
