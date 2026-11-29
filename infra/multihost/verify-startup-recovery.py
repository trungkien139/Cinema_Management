"""Read-only deployment/readiness inventory. Exit nonzero unless all 15 are ready."""
import concurrent.futures
from datetime import datetime, timezone
import getpass
import json
import os
from pathlib import Path
import urllib.error
import urllib.parse
import urllib.request
from portainer_control import Portainer

HERE = Path(__file__).resolve().parent
HOSTS = {'a': '100.90.1.98', 'b': '100.89.119.61', 'c': '100.93.150.22'}
PORTS = {'catalog': 14006, 'seat': 14001, 'booking': 14003, 'payment': 14004, 'notification': 14005}


def http(ip, port, path):
    try:
        try:
            response = urllib.request.urlopen(f'http://{ip}:{port}{path}', timeout=9)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            data = response.read()
            return {'http': response.status, **({'body': json.loads(data)} if path != '/' else {})}
    except Exception as error:
        return {'http': None, 'error': type(error).__name__}


def run():
    if not os.environ.get('PORTAINER_PASSWORD'):
        os.environ['PORTAINER_PASSWORD'] = getpass.getpass('Portainer password: ')
    client = Portainer()
    endpoints = client.request('GET', '/endpoints')

    def host(node):
        ip = HOSTS[node]
        result = {'node': node, 'ip': ip, 'instances': []}
        if node == 'a':
            endpoint = next(e['Id'] for e in endpoints if e.get('URL') == 'unix:///var/run/docker.sock')
        else:
            endpoint = next(e['Id'] for e in endpoints if ip + ':9001' in e.get('URL', ''))
        try:
            client.docker(endpoint, 'GET', '/info', timeout=8)
            items = client.containers(endpoint, 'cinema-lan-' + node)
            for item in items:
                domain = item['Labels']['com.docker.compose.service']
                if domain not in PORTS:
                    continue
                old = client.inspect(endpoint, item['Id'])
                env = dict(v.split('=', 1) for v in old['Config']['Env'] if '=' in v)
                url = urllib.parse.urlsplit(env['DATABASE_URL'])
                result['instances'].append({'service': domain, 'image': old['Config']['Image'],
                    'restartCount': old['RestartCount'], 'startedAt': old['State']['StartedAt'],
                    'health': old['State'].get('Health', {}).get('Status'),
                    'database': url.path.lstrip('/'), 'databaseRole': url.username,
                    'independent': env.get('INDEPENDENT_DATABASES') == 'true'})
        except Exception as error:
            result['agentError'] = type(error).__name__
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
            jobs = {domain: ex.submit(http, ip, port, '/ready') for domain, port in PORTS.items()}
            for domain, job in jobs.items():
                row = next((r for r in result['instances'] if r['service'] == domain), None)
                if row is None:
                    row = {'service': domain}
                    result['instances'].append(row)
                row['ready'] = job.result()
            infra = {name: ex.submit(http, ip, port, path) for name, port, path in
                     [('etcd', 2379, '/health'), ('patroni', 18080, '/patroni'), ('web', 5174, '/')]}
            result['infrastructure'] = {name: job.result() for name, job in infra.items()}
        return result

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        hosts = list(ex.map(host, HOSTS))
    instances = [r for h in hosts for r in h['instances']]
    ready = sum(r['ready']['http'] == 200 for r in instances)
    valid = all(r.get('independent') and r.get('database') == 'cinema_' + r['service']
                and r.get('databaseRole') == 'cinema_' + r['service'] for r in instances)
    report = {'checkedAt': datetime.now(timezone.utc).isoformat(), 'readyInstances': ready,
              'expectedInstances': 15, 'allDatabaseOwnershipValid': valid, 'hosts': hosts}
    output = HERE.parents[1] / 'docs/verification/multihost/startup-rollout-status.json'
    output.write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({'readyInstances': ready, 'expected': 15, 'allDatabaseOwnershipValid': valid,
                      'agentUnavailable': [h['node'] for h in hosts if 'agentError' in h]}))
    return 0 if ready == 15 and valid else 1


if __name__ == '__main__':
    raise SystemExit(run())
