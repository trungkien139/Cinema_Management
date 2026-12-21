"""Add missing replicas without replacing healthy apps or touching PostgreSQL data."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import time
import urllib.request
from urllib.parse import urlsplit
import uuid
from portainer_control import Portainer

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
spec = importlib.util.spec_from_file_location('cutover', HERE / 'cutover-independent.py')
cutover = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cutover)
DOMAINS = ['catalog', 'seat', 'booking', 'payment', 'notification']
HOSTS = cutover.HOSTS
PORTS = cutover.PORTS


def run():
    client = Portainer()
    endpoints = {'a': next(e['Id'] for e in client.request('GET', '/endpoints') if e.get('URL') == 'unix:///var/run/docker.sock')}
    endpoints.update({n: client.environment('Cinema ' + n.upper(), HOSTS[n] + ':9001') for n in ('b', 'c')})
    inventory, domain_templates = {}, {}
    run_id = uuid.uuid4().hex[:10]
    report = {'id': run_id, 'created': [], 'instances': [], 'gateways': [], 'passed': False}
    for node, endpoint in endpoints.items():
        services = {}
        for c in client.containers(endpoint, 'cinema-lan-' + node):
            name = c['Labels']['com.docker.compose.service']
            if name in services:
                raise RuntimeError('DUPLICATE_SERVICE: ' + node + '/' + name)
            services[name] = client.inspect(endpoint, c['Id'])
            if name in DOMAINS:
                env = dict(v.split('=', 1) for v in services[name]['Config']['Env'] if '=' in v)
                if env.get('INDEPENDENT_DATABASES') != 'true' or urlsplit(env.get('DATABASE_URL', '')).path != '/cinema_' + name:
                    raise RuntimeError('INDEPENDENT_DATABASE_REQUIRED: ' + node + '/' + name)
                domain_templates[name] = services[name]
        inventory[node] = services
    if set(domain_templates) != set(DOMAINS):
        raise RuntimeError('MISSING_DOMAIN_TEMPLATE')
    for node, endpoint in endpoints.items():
        services = inventory[node]
        local = next(s for n, s in services.items() if n in DOMAINS)
        local_env = dict(v.split('=', 1) for v in local['Config']['Env'] if '=' in v)
        binding = next(iter(local['HostConfig']['PortBindings'].values()))[0]['HostIp']
        for domain in DOMAINS:
            if domain in services:
                continue
            original = domain_templates[domain]
            env = dict(local_env)
            origin_env = dict(v.split('=', 1) for v in original['Config']['Env'] if '=' in v)
            for key in ('DATABASE_URL', 'SERVICE_DOMAIN', 'PORT'):
                env[key] = origin_env[key]
            env['INSTANCE_ID'] = domain + '-' + node
            config = dict(local['Config'])
            config.pop('Hostname', None)
            config['Image'] = local['Image']  # Native architecture/image already present on this host.
            config['Cmd'] = original['Config']['Cmd']
            config['Env'] = [key + '=' + value for key, value in env.items()]
            config['ExposedPorts'] = original['Config'].get('ExposedPorts') or {}
            config['Labels'] = dict(local['Config']['Labels'])
            config['Labels']['com.docker.compose.service'] = domain
            config['Labels']['com.docker.compose.config-hash'] = hashlib.sha256((run_id + domain).encode()).hexdigest()
            host = dict(local['HostConfig'])
            host['PortBindings'] = {target: [{**b, 'HostIp': binding} for b in bindings]
                                    for target, bindings in original['HostConfig']['PortBindings'].items()}
            config['HostConfig'] = host
            name = 'cinema-lan-' + node + '-' + domain + '-1'
            config['NetworkingConfig'] = {'EndpointsConfig': {
                network: {'Aliases': [name, domain]} for network in local['NetworkSettings']['Networks']}}
            created = client.docker(endpoint, 'POST', '/containers/create?name=' + name, config)['Id']
            client.docker(endpoint, 'POST', '/containers/' + created + '/start')
            report['created'].append({'node': node, 'service': domain, 'id': created})
            services[domain] = client.inspect(endpoint, created)
            print('Started missing replica: ' + node + '/' + domain, flush=True)
    deadline = time.monotonic() + 180
    while True:
        try:
            for node in HOSTS:
                for domain in DOMAINS:
                    with urllib.request.urlopen(f'http://{HOSTS[node]}:{PORTS[domain]}/ready', timeout=7) as r:
                        if r.status != 200:
                            raise RuntimeError('NOT_READY: ' + node + '/' + domain)
            break
        except Exception:
            if time.monotonic() > deadline:
                raise
            time.sleep(3)
    # Only advertise new backends after all fifteen have passed readiness.
    for node, endpoint in endpoints.items():
        services = inventory[node]
        config_dir = cutover.docker_host_path(next(m['Source'] for m in services['pg']['Mounts']
                                                 if m['Destination'] == '/etc/patroni.yml')).rsplit('/', 1)[0]
        image = services['catalog']['Image']
        files = {n: (HERE / n).read_text() for n in ('compose.yml', 'start.sh', 'start.ps1', 'nginx.conf.template')}
        helper = '''const f=require('fs'),p=require('path'),v=JSON.parse(process.env.FILES),b='/config/secrets/replicas-'+process.env.RUN;
f.mkdirSync(b,{recursive:true,mode:0o700});for(const [n,t]of Object.entries(v)){const src='/config/'+n,m=f.statSync(src).mode&0o777;
f.copyFileSync(src,p.join(b,n),f.constants.COPYFILE_EXCL);f.chmodSync(p.join(b,n),0o600);f.writeFileSync(src,t);f.chmodSync(src,m);}'''
        client.one_off(endpoint, image, [config_dir + ':/config'], ['node', '-e', helper],
                       ['FILES=' + json.dumps(files), 'RUN=' + run_id])
        gateway = services['gateway']['Id']
        # Official Nginx image renders only configured environment variables, preserving $host etc.
        client.exec(endpoint, gateway, ['sh', '/docker-entrypoint.d/20-envsubst-on-templates.sh'])
        client.exec(endpoint, gateway, ['nginx', '-t'])
        client.exec(endpoint, gateway, ['nginx', '-s', 'reload'])
        report['gateways'].append({'node': node, 'upstreamsPerService': 3, 'reload': 'graceful'})
        for domain in DOMAINS:
            item = client.inspect(endpoint, services[domain]['Id'])
            env = dict(v.split('=', 1) for v in item['Config']['Env'] if '=' in v)
            report['instances'].append({'node': node, 'service': domain, 'instanceId': env['INSTANCE_ID'],
                                        'database': urlsplit(env['DATABASE_URL']).path.lstrip('/'),
                                        'independent': env['INDEPENDENT_DATABASES'], 'readyHTTP': 200})
        print('Updated host files and Nginx: ' + node, flush=True)
    report['passed'] = True
    (ROOT / 'docs/verification/multihost/fifteen-instances.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({'passed': True, 'instances': len(report['instances']), 'newReplicas': len(report['created'])}), flush=True)


if __name__ == '__main__':
    run()
