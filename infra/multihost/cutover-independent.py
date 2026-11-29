"""Coordinated three-host database cutover. Requires Portainer access to A/B/C.

Usage: PORTAINER_PASSWORD=... python3 infra/multihost/cutover-independent.py [preflight|apply]
Private recovery state stays under secrets/. Never automatically rolls back after target opens.
"""
import concurrent.futures
import hashlib
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import time
import urllib.request
import uuid
from portainer_control import Portainer

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
HOSTS = {'a': '100.90.1.98', 'b': '100.89.119.61', 'c': '100.93.150.22'}
DOMAINS = ['catalog', 'seat', 'booking', 'payment', 'notification']
APPS = {node: list(DOMAINS) for node in HOSTS}
FILES = ['compose.yml', 'haproxy.cfg', 'bootstrap-db.js', 'start.sh', 'start.ps1']
PORTS = {'catalog': 14006, 'seat': 14001, 'booking': 14003, 'payment': 14004, 'notification': 14005}


def docker_host_path(value):
    # Agent talks to Linux Engine directly, bypassing Windows Docker CLI path conversion.
    if re.match(r'^[A-Za-z]:[\\/]', value):
        return '/run/desktop/mnt/host/' + value[0].lower() + '/' + re.sub(r'[\\/]+', '/', value[2:]).lstrip('/')
    return value


def host_config(old):
    config = dict(old['HostConfig'])
    if config.get('Binds'):
        config['Binds'] = [
            (docker_host_path(m['Source']) if m['Type'] == 'bind' else m['Name']) + ':' + m['Destination']
            + (':rw' if m.get('RW', True) else ':ro')
            for m in old['Mounts'] if m['Type'] in ('bind', 'volume')
        ]
    return config


def save(file, state):
    file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor = os.open(str(file) + '.tmp', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, 'w') as output:
        json.dump(state, output, indent=2)
    os.replace(str(file) + '.tmp', file)


def source_js(body):
    script = '''(async()=>{const ctx=await require('./backend/scripts/split-multihost-databases').connection();
    try { BODY } finally {ctx.db.release();await ctx.pool.end();}
    })().catch(e=>{console.error(e.message);process.exitCode=1;});'''.replace('BODY', body)
    result = subprocess.run(['node', '-e', script], cwd=ROOT, capture_output=True, text=True, timeout=60)
    if result.returncode:
        raise RuntimeError(result.stderr[-1000:])
    return json.loads(result.stdout)


def preflight(client):
    environments = client.request('GET', '/endpoints')
    local = next(e['Id'] for e in environments if e.get('URL') == 'unix:///var/run/docker.sock')
    endpoints = {'a': local}
    for node in ('b', 'c'):
        endpoints[node] = client.environment('Cinema ' + node.upper(), HOSTS[node] + ':9001')
    inventory = {}
    for node, endpoint in endpoints.items():
        services = {c['Labels']['com.docker.compose.service']: c
                    for c in client.containers(endpoint, 'cinema-lan-' + node)}
        if not all(name in services for name in APPS[node] + ['pg', 'haproxy', 'gateway']):
            raise RuntimeError('INCOMPLETE_HOST_INVENTORY: ' + node)
        inventory[node] = {}
        for name in APPS[node] + ['pg', 'haproxy', 'gateway']:
            item = client.inspect(endpoint, services[name]['Id'])
            inventory[node][name] = item
            if name in APPS[node]:
                env = dict(value.split('=', 1) for value in item['Config']['Env'] if '=' in value)
                from urllib.parse import urlsplit
                if urlsplit(env.get('DATABASE_URL', '')).path != '/cinema_management' or env.get('INDEPENDENT_DATABASES') == 'true':
                    raise RuntimeError('EXPECTED_SHARED_SOURCE_BEFORE_CUTOVER: ' + node + '/' + name)
        hashes = client.exec(endpoint, services[APPS[node][0]]['Id'], ['node', '-e',
            'const fs=require("fs"),c=require("crypto");console.log(JSON.stringify(Object.fromEntries('
            '["shared/sales-barrier.js","shared/domains.js","shared/database.js"].map(p=>'
            '[p,c.createHash("sha256").update(fs.readFileSync("/app/"+p,"utf8").replace(/\\r\\n/g,"\\n")).digest("hex")]))))'])
        for relative, digest in json.loads(hashes).items():
            if hashlib.sha256((ROOT / 'backend' / relative).read_text().encode()).hexdigest() != digest:
                raise RuntimeError('RUNTIME_CODE_MISMATCH_REBUILD_BEFORE_CUTOVER: ' + node + '/' + relative)
        # Prove the host directory is accessible read/write through Docker BEFORE stopping writers.
        config_dir = docker_host_path(next(m['Source'] for m in inventory[node]['pg']['Mounts'] if m['Destination'] == '/etc/patroni.yml')).rsplit('/', 1)[0]
        if node == 'a':
            config_dir = str(HERE)
        inventory[node]['configDirectory'] = config_dir
        client.one_off(endpoint, inventory[node][APPS[node][0]]['Config']['Image'], [config_dir + ':/config'],
                       ['node', '-e', 'const f=require("fs");f.accessSync("/config/.env",f.constants.R_OK|f.constants.W_OK);'
                        'f.accessSync("/config/compose.yml",f.constants.R_OK|f.constants.W_OK);'])
        probe = 'generated/haproxy-preflight-' + uuid.uuid4().hex[:10] + '.cfg'
        client.one_off(endpoint, inventory[node][APPS[node][0]]['Config']['Image'], [config_dir + ':/config'],
                       ['node', '-e', 'const f=require("fs");f.mkdirSync("/config/generated",{recursive:true});'
                        'f.writeFileSync("/config/"+process.env.PROBE_FILE,process.env.PROBE_CONFIG,{mode:0o644});'],
                       ['PROBE_FILE=' + probe, 'PROBE_CONFIG=' + (HERE / 'haproxy.cfg').read_text()])
        peers = [n for n in HOSTS if n != node]
        client.one_off(endpoint, inventory[node]['haproxy']['Image'],
                       [config_dir + '/' + probe + ':/usr/local/etc/haproxy/haproxy.cfg:ro'],
                       ['haproxy', '-c', '-f', '/usr/local/etc/haproxy/haproxy.cfg'],
                       ['IP_A=' + HOSTS['a'], 'IP_B=' + HOSTS['b'], 'IP_C=' + HOSTS['c'],
                        'NODE_IP=' + HOSTS[node], 'PEER_EDGE_IP=' + HOSTS[peers[0]], 'PEER_EDGE_2_IP=' + HOSTS[peers[1]]],
                       user=inventory[node]['haproxy']['Config'].get('User') or '0')
    return endpoints, inventory


def host_files(client, endpoint, inventory, node, run_id, restore=False):
    files = {name: (HERE / name).read_text() for name in FILES}
    script = (HERE / 'stage-independent-config.js').read_text()
    client.one_off(endpoint, inventory[APPS[node][0]]['Config']['Image'],
                   [inventory['configDirectory'] + ':/config'], ['node', '-e', script],
                   ['CINEMA_CUTOVER=' + json.dumps({'id': run_id, 'restore': restore, 'files': files})])


def replace_container(client, endpoint, old, overrides, run_id):
    name = old['Name'].lstrip('/')
    client.docker(endpoint, 'POST', '/containers/' + old['Id'] + '/stop?t=40')
    client.docker(endpoint, 'POST', '/containers/' + old['Id'] + '/rename?name=' + name + '-before-split-' + run_id)
    config = dict(old['Config'])
    values = dict(value.split('=', 1) for value in config['Env'] if '=' in value)
    values.update(overrides)
    config['Env'] = [key + '=' + value for key, value in values.items()]
    # Keep the exact image used before migration; do not pull a mutable tag mid-cutover.
    config['Image'] = old['Image']
    config['HostConfig'] = host_config(old)
    config['NetworkingConfig'] = {'EndpointsConfig': {
        network: {'Aliases': [alias for alias in details.get('Aliases') or [] if len(alias) != 64]}
        for network, details in old['NetworkSettings']['Networks'].items()}}
    try:
        new_id = client.docker(endpoint, 'POST', '/containers/create?name=' + name, config)['Id']
    except Exception:
        client.docker(endpoint, 'POST', '/containers/' + old['Id'] + '/rename?name=' + name)
        raise
    return {'endpoint': endpoint, 'oldId': old['Id'], 'newId': new_id, 'name': name}


def health():
    results = []
    def probe(item):
        node, name, port = item
        url = f'http://{HOSTS[node]}:{port}/ready'
        with urllib.request.urlopen(url, timeout=8) as response:
            if response.status != 200:
                raise RuntimeError('NOT_READY: ' + node + '/' + name)
            return {'node': node, 'service': name, 'http': response.status}
    deadline = time.monotonic() + 150
    last_error = None
    while time.monotonic() < deadline:
        try:
            with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
                results = list(pool.map(probe, [(node, name, PORTS[name]) for node in APPS for name in APPS[node]]))
            return results
        except Exception as error:
            last_error = error
            time.sleep(3)
    raise RuntimeError('TARGET_READINESS_FAILED: ' + str(last_error))


def cleanup_superseded(client, state, state_file):
    # Private inspect snapshots retain recovery metadata. Do not leave duplicate Compose labels.
    for replacement in state['replacements']:
        if replacement.get('oldRemoved'):
            continue
        old = client.inspect(replacement['endpoint'], replacement['oldId'])
        if old['State']['Running']:
            raise RuntimeError('SUPERSEDED_CONTAINER_UNEXPECTEDLY_RUNNING: ' + replacement['name'])
        client.docker(replacement['endpoint'], 'DELETE', '/containers/' + replacement['oldId'])
        replacement['oldRemoved'] = True
        save(state_file, state)


def run(mode):
    if mode not in ('preflight', 'apply', 'resume'):
        raise RuntimeError('Use preflight | apply | resume STATE_FILE')
    client = Portainer()
    if mode == 'resume':
        state_file = Path(sys.argv[2])
        state = json.loads(state_file.read_text())
        if not state.get('targetOpened'):
            raise RuntimeError('RESUME_ONLY_AFTER_TARGET_OPENED; inspect pre-open rollback state instead')
        for replacement in state['replacements']:
            client.docker(replacement['endpoint'], 'POST', '/containers/' + replacement['newId'] + '/start')
        state['health'] = health(); cleanup_superseded(client, state, state_file)
        state['phase'] = 'complete'; save(state_file, state)
        print(json.dumps({'passed': True, 'stateFile': str(state_file), 'readyInstances': len(state['health'])}))
        return
    endpoints, inventory = preflight(client)
    print('Preflight passed: all three Docker hosts, fifteen app instances, code hashes and config mounts.', flush=True)
    if mode == 'preflight':
        return
    run_id = uuid.uuid4().hex[:10]
    state_file = HERE / 'secrets' / ('independent-cutover-' + run_id + '.json')
    state = {'id': run_id, 'phase': 'preflight', 'endpoints': endpoints, 'inventory': inventory,
             'replacements': [], 'stagedHosts': [], 'targetOpened': False}
    save(state_file, state)
    try:
        jobs = [(endpoints[n], inventory[n][s]['Id']) for n in APPS for s in APPS[n]]
        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
            list(pool.map(lambda item: client.docker(item[0], 'POST', '/containers/' + item[1] + '/stop?t=40'), jobs))
        for endpoint, container in jobs:
            if client.inspect(endpoint, container)['State']['Running']:
                raise RuntimeError('WRITER_STILL_RUNNING')
        print('All fifteen writers stopped. Fencing shared source.', flush=True)
        state['sourceConnectACL'] = source_js('''
const rows=(await ctx.db.query(`SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE r.rolname END role,a.is_grantable
 FROM pg_database d CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a
 LEFT JOIN pg_roles r ON r.oid=a.grantee WHERE d.datname=current_database() AND a.privilege_type='CONNECT'`)).rows;
console.log(JSON.stringify(rows));''')
        state['phase'] = 'fencing'; save(state_file, state)
        source_js('''
await ctx.db.query('REVOKE CONNECT ON DATABASE cinema_management FROM PUBLIC,cinema_catalog,cinema_seat,cinema_booking,cinema_payment,cinema_notification');
await ctx.db.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=current_database()
 AND pid<>pg_backend_pid() AND usename=ANY($1::text[])`,[['cinema_catalog','cinema_seat','cinema_booking','cinema_payment','cinema_notification']]);
console.log('true');''')
        state['phase'] = 'source-fenced'; save(state_file, state)
        result = subprocess.run(['node', 'backend/scripts/split-multihost-databases.js', 'apply'], cwd=ROOT,
                                capture_output=True, text=True, timeout=900)
        if result.returncode:
            raise RuntimeError('MIGRATION_FAILED: ' + result.stderr[-1000:])
        state['migration'] = json.loads(result.stdout)
        state['phase'] = 'import-verified'; save(state_file, state)
        print('Five imports verified; staging host configuration.', flush=True)
        for node in ('a', 'b', 'c'):
            state['stagedHosts'].append(node); save(state_file, state)
            host_files(client, endpoints[node], inventory[node], node, run_id)
        for node in ('a', 'b', 'c'):
            old = inventory[node]['haproxy']
            peers = [n for n in ('a', 'b', 'c') if n != node]
            replacement = replace_container(client, endpoints[node], old, {
                'IP_A': HOSTS['a'], 'IP_B': HOSTS['b'], 'IP_C': HOSTS['c'], 'NODE_IP': HOSTS[node],
                'PEER_EDGE_IP': HOSTS[peers[0]], 'PEER_EDGE_2_IP': HOSTS[peers[1]],
            }, run_id)
            state['replacements'].append(replacement); save(state_file, state)
            client.docker(endpoints[node], 'POST', '/containers/' + replacement['newId'] + '/start')
            client.exec(endpoints[node], replacement['newId'], ['haproxy', '-c', '-f', '/usr/local/etc/haproxy/haproxy.cfg'])
        for node in APPS:
            for domain in APPS[node]:
                old = inventory[node][domain]
                from urllib.parse import urlsplit, urlunsplit
                env = dict(value.split('=', 1) for value in old['Config']['Env'] if '=' in value)
                url = urlsplit(env['DATABASE_URL'])
                replacement = replace_container(client, endpoints[node], old, {
                    'INDEPENDENT_DATABASES': 'true',
                    'DATABASE_URL': urlunsplit((url.scheme, url.netloc, '/cinema_' + domain, url.query, url.fragment)),
                }, run_id)
                state['replacements'].append(replacement); save(state_file, state)
        # From this point requests/workers may write new databases. Never reopen the old source automatically.
        state['targetOpened'] = True; state['phase'] = 'opening-target'; save(state_file, state)
        app_replacements = [r for r in state['replacements'] if '-haproxy-' not in r['name']]
        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
            list(pool.map(lambda r: client.docker(r['endpoint'], 'POST', '/containers/' + r['newId'] + '/start'), app_replacements))
        state['health'] = health()
        cleanup_superseded(client, state, state_file)
        state['phase'] = 'complete'; save(state_file, state)
        print(json.dumps({'passed': True, 'stateFile': str(state_file), 'migration': state['migration'],
                          'readyInstances': len(state['health'])}), flush=True)
    except Exception as error:
        state['error'] = str(error); save(state_file, state)
        if not state['targetOpened']:
            print('Failure before target opened; restoring original configuration and writers.', flush=True)
            try:
                for r in reversed(state['replacements']):
                    client.docker(r['endpoint'], 'DELETE', '/containers/' + r['newId'] + '?force=true')
                    client.docker(r['endpoint'], 'POST', '/containers/' + r['oldId'] + '/rename?name=' + r['name'])
                for node in state['stagedHosts']:
                    host_files(client, endpoints[node], inventory[node], node, run_id, restore=True)
                if 'sourceConnectACL' in state:
                    source_js('''const acl=ACL;const ident=require('./backend/scripts/independent-databases').ident;
await ctx.db.query('REVOKE CONNECT ON DATABASE cinema_management FROM PUBLIC,cinema_catalog,cinema_seat,cinema_booking,cinema_payment,cinema_notification');
for(const r of acl)await ctx.db.query('GRANT CONNECT ON DATABASE cinema_management TO '+(r.role==='PUBLIC'?'PUBLIC':ident(r.role))+(r.is_grantable?' WITH GRANT OPTION':''));
console.log('true');'''.replace('ACL', json.dumps(state['sourceConnectACL'])))
                for node in APPS:
                    for name in APPS[node] + ['haproxy']:
                        client.docker(endpoints[node], 'POST', '/containers/' + inventory[node][name]['Id'] + '/start')
                state['phase'] = 'rolled-back-before-open'; save(state_file, state)
            except Exception as rollback_error:
                state['rollbackError'] = str(rollback_error); save(state_file, state)
        else:
            print('Target may contain new writes. Source stays fenced; repair forward using private state: ' + str(state_file), flush=True)
        raise


if __name__ == '__main__':
    try:
        run(sys.argv[1] if len(sys.argv) > 1 else 'preflight')
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
