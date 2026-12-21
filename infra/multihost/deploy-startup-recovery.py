"""Roll the prepared AMD64 startup-recovery image onto online B/C hosts via Agent."""
import getpass
from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import time
import urllib.request
import uuid
from portainer_control import Portainer

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('cutover', HERE / 'cutover-independent.py')
cutover = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cutover)
TAG = os.environ.get('STARTUP_RECOVERY_IMAGE', 'cinema-backend:startup-20261129-v3-amd64')
DOMAINS = ['catalog', 'seat', 'booking', 'payment', 'notification']


def run():
    if not os.environ.get('PORTAINER_PASSWORD'):
        os.environ['PORTAINER_PASSWORD'] = getpass.getpass('Portainer password: ')
    client = Portainer()
    archive = Path(os.environ.get('STARTUP_RECOVERY_ARCHIVE', str(HERE / 'generated/startup-recovery-v3-amd64.tar.gz')))
    report = {'startedAt': datetime.now(timezone.utc).isoformat(), 'image': TAG, 'applied': [], 'pending': [], 'instances': []}
    root = HERE.parents[1]
    report_path = root / 'docs/verification/multihost/startup-recovery-remote.json'
    def checkpoint():
        report_path.write_text(json.dumps(report, indent=2) + '\n')
    for node in ('b', 'c'):
        target_image = os.environ.get('STARTUP_RECOVERY_IMAGE_' + node.upper(), TAG)
        try:
            endpoint = client.environment('Cinema ' + node.upper(), cutover.HOSTS[node] + ':9001')
            client.docker(endpoint, 'GET', '/info', timeout=8)
        except Exception:
            report['pending'].append(node);checkpoint();print(node + ': Agent offline; no containers changed.', flush=True);continue
        if node == 'b' and not os.environ.get('STARTUP_RECOVERY_IMAGE_B'):
            delta_image = TAG.removesuffix('-amd64') + '-b-amd64'
            try:
                client.docker(endpoint, 'GET', '/images/' + delta_image + '/json')
                target_image = delta_image
            except RuntimeError as error:
                if 'HTTP 404' not in str(error): raise
        try:
            client.docker(endpoint, 'GET', '/images/' + target_image + '/json')
        except RuntimeError as error:
            if 'HTTP 404' not in str(error): raise
            print(node + ': loading prepared native AMD64 image...', flush=True)
            if target_image != TAG:
                raise RuntimeError('Stage the host-specific image before rollout: ' + target_image)
            if not archive.exists():
                raise RuntimeError('Build/save the AMD64 image or stage a verified delta before remote rollout')
            output = client.docker(endpoint, 'POST', '/images/load?quiet=1', archive.read_bytes(),
                                   raw=True, timeout=900, content_type='application/x-tar')
            for line in output.splitlines():
                if line:
                    row = json.loads(line)
                    if row.get('error'): raise RuntimeError(row['error'])
        items = client.containers(endpoint, 'cinema-lan-' + node)
        inventory = {c['Labels']['com.docker.compose.service']: client.inspect(endpoint, c['Id']) for c in items}
        if any(domain not in inventory for domain in DOMAINS): raise RuntimeError('EXPECTED_FIVE_EXISTING_SERVICES: ' + node)
        directory = cutover.docker_host_path(next(m['Source'] for m in inventory['pg']['Mounts']
                                                 if m['Destination'] == '/etc/patroni.yml')).rsplit('/', 1)[0]
        run_id = 'startup-' + uuid.uuid4().hex[:10]
        files = {name: (HERE / name).read_text() for name in
                 ['compose.yml', 'start.sh', 'start.ps1', 'haproxy.cfg', 'nginx.conf.template']}
        helper = (HERE / 'stage-independent-config.js').read_text()
        # Verify the loaded image without connecting to or mutating any database.
        client.one_off(endpoint, target_image, [], ['node', '-e', 'if(typeof require("/app/shared/startup").createStartup!=="function")process.exit(1)'])
        client.one_off(endpoint, target_image, [directory + ':/config'], ['node', '-e', helper],
                       ['CINEMA_CUTOVER=' + json.dumps({'id': run_id, 'files': files, 'onlyEnv': True, 'envPatch': {'BACKEND_IMAGE': target_image}})])
        for domain in DOMAINS:
            old = inventory[domain]
            if old['Config']['Image'] == target_image and old['State']['Running']:
                report['instances'].append({'node': node, 'service': domain, 'image': target_image, 'alreadyCurrent': True})
                checkpoint()
                print(node + '/' + domain + ': already running requested image.', flush=True)
                continue
            private = HERE / 'secrets' / (run_id + '-' + domain + '.json')
            cutover.save(private, old)
            name = old['Name'].lstrip('/')
            client.docker(endpoint, 'POST', '/containers/' + old['Id'] + '/stop?t=40')
            client.docker(endpoint, 'POST', '/containers/' + old['Id'] + '/rename?name=' + name + '-before-' + run_id)
            config = dict(old['Config']);config['Image'] = target_image
            env = dict(v.split('=', 1) for v in config['Env'] if '=' in v)
            env.update(READINESS_TIMEOUT_MS='5000', READINESS_REQUIRE_WRITABLE_DB='true', INTERNAL_HTTP_TIMEOUT_MULTIPLIER='3')
            config['Env'] = [k + '=' + v for k, v in env.items()]
            config['Healthcheck'] = {'Test': ['CMD', 'node', '-e',
                "fetch('http://127.0.0.1:'+(process.env.PORT||4003)+'/ready',{signal:AbortSignal.timeout(8000)}).then(async r=>{console.log(await r.text());process.exit(r.ok?0:1)}).catch(e=>{console.error(e.message);process.exit(1)})"],
                'Interval': 15000000000, 'Timeout': 10000000000, 'Retries': 4, 'StartPeriod': 40000000000}
            config['HostConfig'] = cutover.host_config(old)
            config['NetworkingConfig'] = {'EndpointsConfig': {network: {'Aliases': [name, domain]}
                                                              for network in old['NetworkSettings']['Networks']}}
            created = None
            try:
                created = client.docker(endpoint, 'POST', '/containers/create?name=' + name, config)['Id']
                client.docker(endpoint, 'POST', '/containers/' + created + '/start')
                deadline = time.monotonic() + 30
                for attempt in range(30):
                    try:
                        with urllib.request.urlopen(f'http://{cutover.HOSTS[node]}:{cutover.PORTS[domain]}/live', timeout=3) as response:
                            if response.status == 200: break
                    except Exception:
                        if time.monotonic() >= deadline: raise
                        time.sleep(1)
                else: raise RuntimeError('LIVENESS_NOT_AVAILABLE: ' + name)
            except Exception:
                if created: client.docker(endpoint, 'DELETE', '/containers/' + created + '?force=true')
                client.docker(endpoint, 'POST', '/containers/' + old['Id'] + '/rename?name=' + name)
                client.docker(endpoint, 'POST', '/containers/' + old['Id'] + '/start')
                raise
            client.docker(endpoint, 'DELETE', '/containers/' + old['Id'])
            report['instances'].append({'node': node, 'service': domain, 'image': target_image, 'liveHTTP': 200})
            checkpoint()
            print(node + '/' + domain + ': new image running; liveness passed.', flush=True)
        report['applied'].append(node)
        if os.environ.get('STARTUP_RECOVERY_REFRESH_EDGE') == 'true':
            for edge in ['haproxy', 'gateway']:
                client.docker(endpoint, 'POST', '/containers/' + inventory[edge]['Id'] + '/restart?t=30')
                print(node + '/' + edge + ': restarted with staged timeout configuration.', flush=True)
        checkpoint()
    report['completedAt'] = datetime.now(timezone.utc).isoformat()
    checkpoint()
    print(json.dumps({'applied': report['applied'], 'pendingOffline': report['pending']}))


if __name__ == '__main__':
    run()
