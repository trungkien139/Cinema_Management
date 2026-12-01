"""Persist the verified web origin and roll the three Payment URL producers.

Only Payment reads FRONTEND_URL in the current backend. Other services inherit
the persisted setting on their next normal deployment; no unrelated restart.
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

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
URL='https://cinemax.tail411db8.ts.net'
IPS={'a':'100.90.1.98','b':'100.89.119.61','c':'100.93.150.22'}
spec=importlib.util.spec_from_file_location('cutover',HERE/'cutover-independent.py')
cutover=importlib.util.module_from_spec(spec);spec.loader.exec_module(cutover)


def run():
    # Certificate validation stays enabled. Never switch to an unverified URL.
    with urllib.request.urlopen(URL+'/health',timeout=15) as response:
        if response.status!=200:raise RuntimeError('Shared HTTPS origin is not ready')
    if not os.environ.get('PORTAINER_PASSWORD'):
        os.environ['PORTAINER_PASSWORD']=getpass.getpass('Portainer password: ')
    p=Portainer();endpoints=p.request('GET','/endpoints')
    run_id='web-origin-'+uuid.uuid4().hex[:10]
    report={'startedAt':datetime.now(timezone.utc).isoformat(),'runId':run_id,'url':URL,'nodes':[],'passed':False}
    output=ROOT/'docs/verification/multihost/entry-web-origin.json'
    helper=(HERE/'stage-independent-config.js').read_text()
    for node in ['b','c','a']:
        ep=next(e['Id'] for e in endpoints if (node=='a' and e.get('URL')=='unix:///var/run/docker.sock')
                or (node!='a' and IPS[node]+':9001' in e.get('URL','')))
        items={r['Labels']['com.docker.compose.service']:p.inspect(ep,r['Id'])
               for r in p.containers(ep,'cinema-lan-'+node)}
        old=items['payment'];env=dict(v.split('=',1) for v in old['Config']['Env'] if '=' in v)
        directory=cutover.docker_host_path(next(m['Source'] for m in items['pg']['Mounts']
                     if m['Destination']=='/etc/patroni.yml')).rsplit('/',1)[0]
        payload={'id':run_id+'-'+node,'files':{},'onlyEnv':True,'envPatch':{'FRONTEND_URL':URL}}
        # Private inspect includes the original restart policy and secrets.
        cutover.save(HERE/'secrets'/(run_id+'-'+node+'.json'),old)
        p.one_off(ep,items['catalog']['Config']['Image'],[directory+':/config'],['node','-e',helper],
                  ['CINEMA_CUTOVER='+json.dumps(payload)])
        replaced=None
        try:
            if env.get('FRONTEND_URL')!=URL:
                p.docker(ep,'POST','/containers/'+old['Id']+'/update',{'RestartPolicy':{'Name':'no'}})
                replaced=cutover.replace_container(p,ep,old,{'FRONTEND_URL':URL},run_id)
                p.docker(ep,'POST','/containers/'+replaced['newId']+'/start')
            deadline=time.monotonic()+100
            while True:
                try:
                    with urllib.request.urlopen('http://'+IPS[node]+':14004/ready',timeout=8) as response:
                        if response.status==200:break
                except Exception:pass
                if time.monotonic()>=deadline:raise RuntimeError('Payment readiness timed out on '+node)
                time.sleep(2)
            current=p.inspect(ep,replaced['newId'] if replaced else old['Id'])
            values=dict(v.split('=',1) for v in current['Config']['Env'] if '=' in v)
            assert values['FRONTEND_URL']==URL and values['DATABASE_URL']==env['DATABASE_URL']
            assert current['Image']==old['Image']
            if replaced:p.docker(ep,'DELETE','/containers/'+old['Id'])
            report['nodes'].append({'node':node,'paymentReadyHTTP':200,'canonicalOrigin':URL,
                                    'hostEnvironmentPersisted':True,'sameDatabaseAndImage':True,
                                    'paymentRecreated':bool(replaced)})
            output.write_text(json.dumps(report,indent=2)+'\n')
            print(node.upper()+': canonical origin persisted, Payment ready.',flush=True)
        except Exception as error:
            if replaced:
                p.docker(ep,'DELETE','/containers/'+replaced['newId']+'?force=true')
                p.docker(ep,'POST','/containers/'+old['Id']+'/rename?name='+old['Name'].lstrip('/'))
            p.docker(ep,'POST','/containers/'+old['Id']+'/update',{'RestartPolicy':old['HostConfig']['RestartPolicy']})
            p.docker(ep,'POST','/containers/'+old['Id']+'/start')
            payload['restore']=True
            p.one_off(ep,items['catalog']['Config']['Image'],[directory+':/config'],['node','-e',helper],
                      ['CINEMA_CUTOVER='+json.dumps(payload)])
            report['failedNode']=node;report['errorType']=type(error).__name__
            output.write_text(json.dumps(report,indent=2)+'\n');raise
    report['passed']=True;report['completedAt']=datetime.now(timezone.utc).isoformat()
    output.write_text(json.dumps(report,indent=2)+'\n')


if __name__=='__main__':run()
