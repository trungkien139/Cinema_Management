"""Controlled hard loss of one CineMax host's 12 containers; restore before next trial.

Portainer/Agents, Tailscale, the physical host and unrelated projects remain running.
An explicit flag is required. Private restart-policy recovery state is persisted first.
"""
import argparse
import concurrent.futures
from datetime import datetime, timezone
import getpass
import json
import os
from pathlib import Path
import subprocess
import time
import urllib.error
import urllib.request
import uuid
from portainer_control import Portainer

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
IPS = {'a': '100.90.1.98', 'b': '100.89.119.61', 'c': '100.93.150.22'}
APPS = {'catalog': 14006, 'seat': 14001, 'booking': 14003, 'payment': 14004, 'notification': 14005}
SERVICES = ['etcd', 'redis', 'sentinel', 'kafka', 'pg', 'haproxy', 'gateway', *APPS]


def now():
    return datetime.now(timezone.utc).isoformat()


def write(file, value, private=False):
    file.parent.mkdir(parents=True, exist_ok=True, mode=0o700 if private else 0o755)
    temp = file.with_suffix(file.suffix + '.tmp')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600 if private else 0o644)
    with os.fdopen(fd, 'w') as stream:
        json.dump(value, stream, indent=2); stream.write('\n'); stream.flush(); os.fsync(stream.fileno())
    os.replace(temp, file)


def request(ip, port, route):
    try:
        with urllib.request.urlopen(f'http://{ip}:{port}{route}', timeout=7) as response:
            data = response.read()
            return response.status, json.loads(data)
    except Exception:
        return None, None


def wait_apps(nodes, seconds=180, metrics=None, started=None):
    deadline = time.monotonic() + seconds
    last = None
    while time.monotonic() < deadline:
        with concurrent.futures.ThreadPoolExecutor(max_workers=18) as executor:
            jobs = {(node, service): executor.submit(request, IPS[node], port, '/ready')
                    for node in nodes for service, port in APPS.items()}
            reads = {node: executor.submit(request, IPS[node], 5174, '/api/catalog/movies') for node in nodes}
            last = {n + '/' + s: job.result()[0] for (n, s), job in jobs.items()}
            read_ok = all((value := job.result())[0] == 200 and value[1].get('items') for job in reads.values())
        if read_ok and metrics is not None and 'catalogReadReadyMs' not in metrics:
            metrics['catalogReadReadyMs'] = round((time.monotonic() - started) * 1000)
        if all(value == 200 for value in last.values()) and read_ok:
            if metrics is not None:
                metrics['allSurvivorServicesReadyMs'] = round((time.monotonic() - started) * 1000)
            return last
        time.sleep(2)
    raise RuntimeError('READINESS_TIMEOUT: ' + json.dumps(last))


def inspect(nodes, booking=None, digest=None, timeout=55):
    env = {**os.environ, 'HA_NODES': ','.join(nodes)}
    if booking: env['HA_ACK_BOOKING_ID'] = booking
    if digest: env['HA_EXPECT_ACK_SHA'] = digest
    run = subprocess.run(['node', 'backend/scripts/inspect-multihost-ha.js'], cwd=ROOT, env=env,
                         capture_output=True, text=True, timeout=timeout)
    if run.returncode:
        raise RuntimeError('INFRA_CHECK: ' + run.stderr[-600:])
    return json.loads(run.stdout.strip().splitlines()[-1])


def wait_infra(nodes, booking=None, digest=None, seconds=300):
    deadline = time.monotonic() + seconds
    last = ''
    while time.monotonic() < deadline:
        try: return inspect(nodes, booking, digest)
        except (RuntimeError, subprocess.TimeoutExpired) as error:
            last = str(error)
            time.sleep(3)
    raise RuntimeError('INFRA_RECOVERY_TIMEOUT: ' + last)


def smoke(origin, count, output):
    env = {**os.environ, 'MULTIHOST_SMOKE_FIXTURE_ACCOUNT': 'true', 'MULTIHOST_EXPECTED_REPLICAS': str(count),
           'MULTIHOST_SMOKE_ORIGIN': origin, 'MULTIHOST_SMOKE_REPORT': str(output)}
    run = subprocess.run(['node', 'backend/scripts/verify-multihost-independent.js'], cwd=ROOT, env=env,
                         capture_output=True, text=True, timeout=240)
    if run.returncode: raise RuntimeError('BUSINESS_SMOKE: ' + run.stderr[-700:])
    result = json.loads(output.read_text())
    if not result['passed']: raise RuntimeError('BUSINESS_SMOKE_NOT_PASSED')
    return result


def restore(client, state):
    node = state.get('activeNode')
    if not node: return
    endpoint = state['endpoints'][node]
    inventory = state['inventory'][node]
    for service in SERVICES:
        row = inventory[service]
        client.docker(endpoint, 'POST', '/containers/' + row['id'] + '/update',
                      {'RestartPolicy': row['restartPolicy']})
    for service in SERVICES:
        client.docker(endpoint, 'POST', '/containers/' + inventory[service]['id'] + '/start', timeout=40)
    print(node.upper() + ': original restart policies restored; all 12 containers started.', flush=True)


def run(args):
    if not os.environ.get('PORTAINER_PASSWORD'):
        os.environ['PORTAINER_PASSWORD'] = getpass.getpass('Portainer password: ')
    client = Portainer()
    if args.restore:
        state_file = Path(args.restore)
        state = json.loads(state_file.read_text()); restore(client, state)
        wait_apps(list(IPS)); wait_infra(list(IPS))
        state['activeNode'] = None; write(state_file, state, True)
        return
    if not args.allow_host_fault:
        raise RuntimeError('Add --allow-host-fault to authorize killing one project host at a time')
    nodes = args.nodes.split(',')
    if len(set(nodes)) != len(nodes) or any(n not in IPS for n in nodes): raise ValueError('Invalid nodes')
    run_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + uuid.uuid4().hex[:6]
    output = ROOT / 'docs/verification/multihost' / ('ha-hosts-' + run_id)
    output.mkdir(parents=True)
    state_file = HERE / 'secrets' / ('ha-hosts-' + run_id + '.json')
    endpoints = {'a': next(e['Id'] for e in client.request('GET', '/endpoints') if e.get('URL') == 'unix:///var/run/docker.sock')}
    for n in ('b','c'): endpoints[n] = client.environment('Cinema ' + n.upper(), IPS[n] + ':9001')
    state = {'runId': run_id, 'activeNode': None, 'endpoints': endpoints, 'inventory': {}}
    for node, endpoint in endpoints.items():
        client.docker(endpoint, 'GET', '/info', timeout=10)
        inventory = {}
        for row in client.containers(endpoint, 'cinema-lan-' + node):
            service = row['Labels']['com.docker.compose.service']
            if service not in SERVICES: continue
            old = client.inspect(endpoint, row['Id'])
            if not old['State']['Running']: raise RuntimeError('PREFLIGHT_STOPPED: ' + node + '/' + service)
            inventory[service] = {'id': old['Id'], 'name': old['Name'], 'restartPolicy': old['HostConfig']['RestartPolicy']}
        if set(inventory) != set(SERVICES): raise RuntimeError('Expected exactly 12 project components on ' + node)
        state['inventory'][node] = inventory
    write(state_file, state, True)
    report = {'runId': run_id, 'startedAt': now(), 'mode': 'SIGKILL all 12 CineMax containers on one host; physical host/Agent/Tailscale remain alive',
              'scope': 'cinema-lan-a/b/c only', 'passed': False, 'trials': []}
    write(output / 'report.json', report)
    try:
        wait_apps(list(IPS)); write(output/'preflight.json', wait_infra(list(IPS)))
        for node in nodes:
            survivors = [n for n in IPS if n != node]
            origin = 'http://' + IPS[survivors[0]] + ':5174'
            print(node.upper() + ': creating acknowledged baseline before fault...', flush=True)
            before = smoke(origin, 3, output/(node+'-before-flow.json'))
            baseline = wait_infra(list(IPS), before['bookingId']); write(output/(node+'-before-infra.json'), baseline)
            # Flush the acknowledged sample and comparison digest to disk before killing anything.
            journal = {'at': now(), 'faultNode': node, 'bookingId': before['bookingId'], 'sha256': baseline['ack']['sha256']}
            with (output/'ack-journal.jsonl').open('a') as stream:
                stream.write(json.dumps(journal)+'\n'); stream.flush(); os.fsync(stream.fileno())
            trial = {'node': node, 'survivors': survivors, 'originDuringFault': origin,
                     'beforePrimary': baseline['postgres']['primary'], 'beforeRedisMaster': next(r['node'] for r in baseline['redis'] if r['role']=='master'),
                     'ackBookingId': before['bookingId'], 'passed': False, 'metrics': {}}
            report['trials'].append(trial)
            state['activeNode'] = node; write(state_file, state, True)
            try:
                endpoint = endpoints[node]; inventory = state['inventory'][node]
                for row in inventory.values():
                    client.docker(endpoint, 'POST', '/containers/'+row['id']+'/update', {'RestartPolicy': {'Name': 'no'}})
                started = time.monotonic(); trial['faultStartedAt'] = now()
                def kill(row):
                    try: client.docker(endpoint, 'POST', '/containers/'+row['id']+'/kill?signal=SIGKILL', timeout=20)
                    except RuntimeError:
                        if client.inspect(endpoint,row['id'])['State']['Running']: raise
                with concurrent.futures.ThreadPoolExecutor(max_workers=12) as executor:
                    list(executor.map(kill, inventory.values()))
                trial['metrics']['killBatchMs'] = round((time.monotonic()-started)*1000)
                trial['stoppedContainers'] = [s for s,r in inventory.items() if not client.inspect(endpoint,r['id'])['State']['Running']]
                if len(trial['stoppedContainers']) != 12: raise RuntimeError('Host simulation did not stop all 12 components')
                write(output/'report.json',report)
                print(node.upper()+': all 12 stopped; observing failover...',flush=True)
                wait_apps(survivors, metrics=trial['metrics'], started=started)
                during = wait_infra(survivors,before['bookingId'],baseline['ack']['sha256'])
                write(output/(node+'-during-infra.json'),during)
                trial['metrics']['infrastructureAndAckVerifiedMs'] = round((time.monotonic()-started)*1000)
                trial['afterPrimary'] = during['postgres']['primary']
                trial['afterRedisMaster'] = next(r['node'] for r in during['redis'] if r['role']=='master')
                trial['ackSampleUnchanged'] = True
                print(node.upper()+': surviving infrastructure and ACK sample verified; testing new transactions...',flush=True)
                after = smoke(origin,2,output/(node+'-during-flow.json'))
                for field,label in [('bookingAcknowledgedAt','newBookingAckMs'),('paymentAcknowledgedAt','newPaymentAckMs')]:
                    trial['metrics'][label] = round((datetime.fromisoformat(after[field].replace('Z','+00:00')) - datetime.fromisoformat(trial['faultStartedAt'])).total_seconds()*1000)
                trial['businessFlowPassedWhileDown'] = after['passed']
                trial['observedAckSampleRpo'] = '0 missing rows/state changes for this journalled sample; not a global RPO guarantee'
                trial['passed'] = True
            finally:
                restore_started = time.monotonic(); restore(client,state)
                wait_apps(list(IPS),seconds=240)
                rejoined = wait_infra(list(IPS),before['bookingId'],baseline['ack']['sha256'],seconds=360)
                write(output/(node+'-rejoined-infra.json'),rejoined)
                trial['restoredAndRejoined'] = True
                trial['metrics']['restoreAndRejoinMs'] = round((time.monotonic()-restore_started)*1000)
                state['activeNode'] = None; write(state_file,state,True)
                write(output/'report.json',report)
                print(node.upper()+': all three hosts restored; PG/Redis/Kafka replication healthy.',flush=True)
        report['passed'] = all(t['passed'] and t.get('restoredAndRejoined') for t in report['trials'])
    except Exception as error:
        report['error'] = str(error)[-1200:]
        if state['activeNode']:
            try: restore(client,state)
            except Exception as recovery_error: report['restoreError'] = str(recovery_error)[-600:]
        raise
    finally:
        report['completedAt'] = now(); write(output/'report.json',report)
        write(ROOT/'docs/verification/multihost/ha-hosts-latest.json',{'report':str((output/'report.json').relative_to(ROOT)),**report})
        print(json.dumps({'passed':report['passed'],'report':str(output/'report.json'),'restoreState':str(state_file)}),flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--nodes',default='a,b,c')
    parser.add_argument('--allow-host-fault',action='store_true')
    parser.add_argument('--restore')
    run(parser.parse_args())
