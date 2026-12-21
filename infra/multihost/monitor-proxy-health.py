"""Read-only, bounded observation of SQL routing and all 15 app replicas.

PORTAINER_PASSWORD must be supplied privately. No container changes, SQL replay
or failover actions. A successful window is evidence only for that window.
"""
import concurrent.futures
import csv
from datetime import datetime, timezone
import getpass
import io
import json
import os
from pathlib import Path
import time
import urllib.error
import urllib.request
from portainer_control import Portainer

HOSTS = {'a': ('100.90.1.98', 3), 'b': ('100.89.119.61', 5), 'c': ('100.93.150.22', 4)}
PORTS = {'catalog': 14006, 'seat': 14001, 'booking': 14003, 'payment': 14004, 'notification': 14005}


def http(url):
    start = time.monotonic()
    try:
        with urllib.request.urlopen(url, timeout=10) as response:
            response.read()
            return {'http': response.status, 'seconds': round(time.monotonic()-start, 3)}
    except urllib.error.HTTPError as error:
        return {'http': error.code}
    except Exception as error:
        return {'http': None, 'error': type(error).__name__}


def run():
    if not os.environ.get('PORTAINER_PASSWORD'):
        os.environ['PORTAINER_PASSWORD'] = getpass.getpass('Portainer password: ')
    p = Portainer()
    endpoints = p.request('GET', '/endpoints')
    # IDs are local to each Portainer installation, not part of the topology.
    for node,(ip,_) in list(HOSTS.items()):
        endpoint = next(e['Id'] for e in endpoints if
            (node=='a' and e.get('URL')=='unix:///var/run/docker.sock') or
            (node!='a' and ip+':9001' in e.get('URL','')))
        HOSTS[node] = (ip,endpoint)
    inventories = {n: {r['Labels']['com.docker.compose.service']:r['Id']
        for r in p.containers(ep, 'cinema-lan-'+n)} for n, (_,ep) in HOSTS.items()}
    report = {'startedAt': datetime.now(timezone.utc).isoformat(), 'samples': [],
              'scope': 'Read-only steady-state checks; no injected host failure'}
    duration = int(os.environ.get('HEALTH_MONITOR_SECONDS', '600'))
    deadline = time.monotonic()+duration
    baseline = {}
    output = Path(__file__).resolve().parents[2]/'docs/verification/multihost/healthcheck-fix-observation.json'

    def proxy(node):
        _,ep = HOSTS[node]
        text = p.exec(ep, inventories[node]['haproxy'], ['wget','-qO-','http://127.0.0.1:8404/stats;csv'])
        rows = list(csv.DictReader(io.StringIO(text)))
        return [{k:r.get(k) for k in ['svname','status','check_status','check_duration','chkdown','last_chk']}
                for r in rows if r.get('# pxname')=='postgres']

    with concurrent.futures.ThreadPoolExecutor(max_workers=20) as ex:
        while True:
            sample = {'at': datetime.now(timezone.utc).isoformat(), 'proxies': {}, 'readiness': {}, 'web': {}}
            jobs = {n:ex.submit(proxy,n) for n in HOSTS}
            ready = {(n,s):ex.submit(http, f'http://{ip}:{port}/ready')
                     for n,(ip,_) in HOSTS.items() for s,port in PORTS.items()}
            web = {n:ex.submit(http, f'http://{ip}:5174/') for n,(ip,_) in HOSTS.items()}
            for n,job in jobs.items():
                try: sample['proxies'][n] = job.result()
                except Exception as error: sample['proxies'][n] = {'error': type(error).__name__}
            for (n,s),job in ready.items(): sample['readiness'][n+'/'+s] = job.result()
            sample['web'] = {n:job.result() for n,job in web.items()}
            problems = []
            for n,rows in sample['proxies'].items():
                if not isinstance(rows,list): problems.append(n+':stats-unavailable'); continue
                up = [r for r in rows if r['svname'].startswith('pg-') and r['status']=='UP']
                if len(up)!=1: problems.append(n+':primary-count='+str(len(up)))
                for row in up:
                    key=n+'/'+row['svname']; count=int(row['chkdown'] or 0)
                    baseline.setdefault(key,count)
                    if count!=baseline[key]: problems.append(key+':marked-down')
                    # HAProxy prefixes the last result with '* ' while the
                    # next check is in progress; this is not a failed check.
                    # https://www.haproxy.com/documentation/haproxy-runtime-api/reference/show-stat/
                    if (row['check_status'] or '').removeprefix('* ').strip()!='L7OK':
                        problems.append(key+':'+str(row['check_status']))
            problems += [k+':not-ready' for k,v in sample['readiness'].items() if v['http']!=200]
            problems += [n+':web-failed' for n,v in sample['web'].items() if v['http']!=200]
            sample['problems']=problems
            report['samples'].append(sample)
            output.write_text(json.dumps(report,indent=2)+'\n')
            print(json.dumps({'sample':len(report['samples']),'ready':sum(v['http']==200 for v in sample['readiness'].values()),'problems':problems}),flush=True)
            if time.monotonic()>=deadline: break
            time.sleep(min(15,max(0,deadline-time.monotonic())))
    report['completedAt']=datetime.now(timezone.utc).isoformat()
    report['requestedDurationSeconds']=duration
    report['passed']=all(not s['problems'] for s in report['samples'])
    report['limitations']='Periodic samples; not continuous proof of availability or a new host-loss trial.'
    output.write_text(json.dumps(report,indent=2)+'\n')
    return 0 if report['passed'] else 1


if __name__=='__main__': raise SystemExit(run())
