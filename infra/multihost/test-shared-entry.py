"""Keep one browser session while each shared-URL entry serves alone.

Only the three cinema-entry containers are faulted. App/data/Agent containers
remain running. Restart policies and nodes are restored even after test errors.
"""
import argparse
from datetime import datetime, timezone
import getpass
import json
import os
from pathlib import Path
import subprocess
import time
import uuid
from portainer_control import Portainer

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
IPS={'a':'100.90.1.98','b':'100.89.119.61','c':'100.93.150.22'}


def run():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--allow-entry-fault',action='store_true',required=True)
    args=parser.parse_args()
    if not os.environ.get('PORTAINER_PASSWORD'):
        os.environ['PORTAINER_PASSWORD']=getpass.getpass('Portainer password: ')
    p=Portainer();endpoints=p.request('GET','/endpoints');nodes={}
    for n,ip in IPS.items():
        ep=next(e['Id'] for e in endpoints if (n=='a' and e.get('URL')=='unix:///var/run/docker.sock')
                or (n!='a' and ip+':9001' in e.get('URL','')))
        entries=p.containers(ep,'cinema-entry-'+n)
        assert len(entries)==1
        old=p.inspect(ep,entries[0]['Id'])
        assert old['State']['Running'] and old['Config']['Labels']['io.cinemax.component']=='stable-entry'
        gateway=next(r for r in p.containers(ep,'cinema-lan-'+n)
                     if r['Labels']['com.docker.compose.service']=='gateway')
        nodes[n]={'endpoint':ep,'id':old['Id'],'restartPolicy':old['HostConfig']['RestartPolicy'],
                  'gateway':p.inspect(ep,gateway['Id'])['Config']['Hostname']}
    state_path=HERE/'secrets'/('entry-fault-'+uuid.uuid4().hex[:10]+'.json')
    state_path.write_text(json.dumps({'nodes':nodes,'restored':False},indent=2)+'\n');state_path.chmod(0o600)
    report={'startedAt':datetime.now(timezone.utc).isoformat(),
            'scope':'Hard loss of entry containers only; app/data hosts remain online',
            'url':'https://cinemax.tail411db8.ts.net','phases':[],'passed':False,'restored':False}
    output=ROOT/'docs/verification/multihost/entry-failover.json'
    browser=None

    def start(n):
        v=nodes[n];p.docker(v['endpoint'],'POST','/containers/'+v['id']+'/start')
        deadline=time.monotonic()+90
        while time.monotonic()<deadline:
            try:
                status=json.loads(p.exec(v['endpoint'],v['id'],['tailscale','status','--json']))
                if status.get('BackendState')=='Running' and status.get('Self',{}).get('CapMap',{}).get('service-host'):
                    return
            except RuntimeError:pass
            time.sleep(2)
        raise RuntimeError('Entry did not rejoin: '+n)

    def stop(n):
        v=nodes[n]
        p.docker(v['endpoint'],'POST','/containers/'+v['id']+'/update',{'RestartPolicy':{'Name':'no'}})
        p.docker(v['endpoint'],'POST','/containers/'+v['id']+'/kill?signal=KILL')
        assert not p.inspect(v['endpoint'],v['id'])['State']['Running']

    def read_until(key):
        while True:
            line=browser.stdout.readline()
            if not line:raise RuntimeError('Browser verifier exited unexpectedly')
            row=json.loads(line)
            if 'error' in row:raise RuntimeError('Browser verification failed: '+row['message'])
            if row.get('ok'):
                report['phases'].append(row);output.write_text(json.dumps(report,indent=2)+'\n')
                print(json.dumps({'phase':row['label'],'gateway':row['gateway'],'seconds':row['seconds'],
                                  'sameSession':row['sameToken'],'websocket':row['websocketReceivedFrames']}),flush=True)
            if row.get(key):return row

    def phase(n):
        print('Verifying the same URL with only entry '+n.upper()+'.',flush=True)
        browser.stdin.write(json.dumps({'action':'check','label':'only-'+n,'expectedGateway':nodes[n]['gateway']})+'\n')
        browser.stdin.flush();read_until('ok')

    try:
        child_env={**os.environ,'NODE_TLS_REJECT_UNAUTHORIZED':'1'}
        child_env.pop('PORTAINER_PASSWORD',None)
        browser=subprocess.Popen(['node','backend/scripts/verify-shared-entry-browser.js'],cwd=ROOT,env=child_env,
                                 stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        read_until('ready')
        stop('b');stop('c');phase('a')
        start('b');stop('a');phase('b')
        start('c');stop('b');phase('c')
        report['passed']=True
    except Exception as error:
        report['testErrorType']=type(error).__name__
        report['testError']=str(error)[:240]
        raise
    finally:
        restore_errors=[]
        for n,v in nodes.items():
            try:
                p.docker(v['endpoint'],'POST','/containers/'+v['id']+'/update',{'RestartPolicy':v['restartPolicy']})
                start(n)
            except Exception as error:restore_errors.append({'node':n,'errorType':type(error).__name__})
        report['restored']=not restore_errors;report['restoreErrors']=restore_errors
        state_path.write_text(json.dumps({'nodes':nodes,'restored':report['restored']},indent=2)+'\n')
        if browser:
            try:
                if report['passed'] and report['restored']:
                    browser.stdin.write(json.dumps({'action':'check','label':'restored'})+'\n');browser.stdin.flush();read_until('ok')
                    browser.stdin.write('{"action":"finish"}\n');browser.stdin.flush();read_until('completed')
            except Exception as error:
                report['passed']=False
                report['browserFinalizationErrorType']=type(error).__name__
            finally:
                try:browser.stdin.close()
                except BrokenPipeError:pass
                try:browser.wait(timeout=45)
                except subprocess.TimeoutExpired:
                    browser.terminate();report['passed']=False;browser.wait(timeout=10)
        report['completedAt']=datetime.now(timezone.utc).isoformat()
        report['passed']=report['passed'] and report['restored'] and browser is not None and browser.returncode==0
        output.write_text(json.dumps(report,indent=2)+'\n')
    if not report['passed']:raise RuntimeError('Shared-entry verification failed; inspect evidence and restoration state')


if __name__=='__main__':run()
