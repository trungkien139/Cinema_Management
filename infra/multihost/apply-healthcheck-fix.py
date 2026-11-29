"""Roll out HAProxy/Patroni health budgets without restarting PostgreSQL.

Only the Patroni REST monitoring connection is renewed; no application SQL,
heartbeat, data volume, leader-election policy or runtime DB URL is changed.
"""
from datetime import datetime, timezone
import getpass
import importlib.util
import json
import os
from pathlib import Path
import time
import urllib.request
import uuid
from portainer_control import Portainer

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
IPS = {'a': '100.90.1.98', 'b': '100.89.119.61', 'c': '100.93.150.22'}
spec = importlib.util.spec_from_file_location('cutover', HERE/'cutover-independent.py')
cutover = importlib.util.module_from_spec(spec); spec.loader.exec_module(cutover)


def pg_status(node):
    with urllib.request.urlopen('http://'+IPS[node]+':18080/patroni', timeout=15) as response:
        return json.load(response)


def run():
    if not os.environ.get('PORTAINER_PASSWORD'):
        os.environ['PORTAINER_PASSWORD'] = getpass.getpass('Portainer password: ')
    client = Portainer()
    files = {name:(HERE/name).read_text() for name in ['haproxy.cfg','patroni.yml']}
    helper = (HERE/'stage-independent-config.js').read_text()
    run_id = 'health-' + uuid.uuid4().hex[:10]
    result = {'startedAt':datetime.now(timezone.utc).isoformat(),'runId':run_id,
              'nodes':[],'postgresRestarted':False,'forcedPromotion':False}
    output = ROOT/'docs/verification/multihost/healthcheck-fix-rollout.json'
    local = next(e['Id'] for e in client.request('GET','/endpoints') if e.get('URL')=='unix:///var/run/docker.sock')
    # Standbys first, then the emulated Mac node. Only the proxy is restarted.
    for node in ['b','c','a']:
        endpoint = local if node=='a' else client.environment('Cinema '+node.upper(),IPS[node]+':9001')
        items = {r['Labels']['com.docker.compose.service']:client.inspect(endpoint,r['Id'])
                 for r in client.containers(endpoint,'cinema-lan-'+node)}
        pg,proxy = items['pg'],items['haproxy']
        before = pg_status(node)
        directory = cutover.docker_host_path(next(m['Source'] for m in pg['Mounts']
            if m['Destination']=='/etc/patroni.yml')).rsplit('/',1)[0]
        payload = {'id':run_id+'-'+node,'files':files,'onlyEnv':True,'envPatch':{}}
        image = items['catalog']['Config']['Image']
        client.one_off(endpoint,image,[directory+':/config'],['node','-e',helper],['CINEMA_CUTOVER='+json.dumps(payload)])
        try:
            client.exec(endpoint,proxy['Id'],['haproxy','-c','-f','/usr/local/etc/haproxy/haproxy.cfg'])
            client.exec(endpoint,pg['Id'],['patroni','--validate-config','--ignore-listen-port','/etc/patroni.yml'])
            req = urllib.request.Request('http://'+IPS[node]+':18080/reload',data=b'{}',
                headers={'Content-Type':'application/json'},method='POST')
            with urllib.request.urlopen(req,timeout=30) as response:
                if response.status not in [200,202]:raise RuntimeError('Patroni reload rejected')
            deadline = time.monotonic()+45
            unix = False
            while time.monotonic()<deadline:
                # Close only the REST status session. The heartbeat/application
                # sessions remain intact; fresh REST sessions use the new kwargs.
                client.exec(endpoint,pg['Id'],['psql','-h','/tmp','-U','postgres','-d','postgres','-At','-c',
                    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name='Patroni restapi' AND pid<>pg_backend_pid()"])
                time.sleep(2)
                status = pg_status(node)
                value = client.exec(endpoint,pg['Id'],['psql','-h','/tmp','-U','postgres','-d','postgres','-At','-c',
                    "SELECT bool_and(client_addr IS NULL) FROM pg_stat_activity WHERE application_name='Patroni restapi'"]).strip()
                if value=='t' and status.get('state')=='running' and status.get('postmaster_start_time'):
                    unix=True;break
            if not unix:raise RuntimeError('Patroni REST did not reconnect over Unix socket')
            if before['postmaster_start_time']!=status['postmaster_start_time']:
                raise RuntimeError('Unexpected PostgreSQL restart')
            client.docker(endpoint,'POST','/containers/'+proxy['Id']+'/restart?t=15',timeout=40)
            # Health check cycles need time to classify the two standbys.
            time.sleep(3)
            client.exec(endpoint,proxy['Id'],['wget','-qO-','http://127.0.0.1:8404/stats;csv'])
            current = client.inspect(endpoint,pg['Id'])
            assert current['State']['StartedAt']==pg['State']['StartedAt']
            result['nodes'].append({'node':node,'unixSocketVerified':True,'postgresStartUnchanged':True,
                'postgresRole':status['role'],'timeline':status['timeline'],'proxyRestarted':True,
                'configurationValidated':True,'proxyCheckSeconds':10,'postgresMonitorQuerySeconds':5})
            output.write_text(json.dumps(result,indent=2)+'\n')
            print(node.upper()+': config validated, Patroni REST on Unix socket, proxy updated; PostgreSQL not restarted.',flush=True)
        except Exception as error:
            # An operator may supply a pre-edit A snapshot, since A bind-mounts
            # this checkout. Never silently restore a stale snapshot from a
            # previous rollout. Other cases use this run's staged backup.
            original_a = os.environ.get('HEALTH_FIX_ORIGINAL_A_ROLLBACK')
            if node=='a' and original_a:
                for name in files:
                    (HERE/name).write_bytes((Path(original_a)/name).read_bytes())
            else:
                payload['restore']=True
                client.one_off(endpoint,image,[directory+':/config'],['node','-e',helper],['CINEMA_CUTOVER='+json.dumps(payload)])
            result['passed']=False
            result['failedNode']=node
            result['errorType']=type(error).__name__
            # Restoring a file alone does not restore the running processes.
            # Reload Patroni and the edge from the restored configuration; do
            # not terminate sessions or restart PostgreSQL during rollback.
            try:
                request = urllib.request.Request('http://'+IPS[node]+':18080/reload',data=b'{}',
                    headers={'Content-Type':'application/json'},method='POST')
                with urllib.request.urlopen(request,timeout=30) as response: response.read()
                client.exec(endpoint,proxy['Id'],['haproxy','-c','-f','/usr/local/etc/haproxy/haproxy.cfg'])
                client.docker(endpoint,'POST','/containers/'+proxy['Id']+'/restart?t=15',timeout=40)
                result['rollbackRequested']=True
            except Exception as rollback_error:
                result['rollbackErrorType']=type(rollback_error).__name__
            output.write_text(json.dumps(result,indent=2)+'\n')
            raise
    result['completedAt']=datetime.now(timezone.utc).isoformat();result['passed']=True
    output.write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({'applied':[r['node'] for r in result['nodes']],'postgresRestarted':False}))


if __name__=='__main__':run()
