"""Roll out a verified native integration image on A; preserve configuration/data.
B/C require their own native build and a later coordinated rollout.
Credentials are read from PORTAINER_PASSWORD, never from source or reports.
"""
import importlib.util
import hashlib
import json
import os
from pathlib import Path
import time
import urllib.request
from datetime import datetime,timezone
from portainer_control import Portainer
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
spec=importlib.util.spec_from_file_location('cutover',HERE/'cutover-independent.py')
cutover=importlib.util.module_from_spec(spec);spec.loader.exec_module(cutover)

def run():
    receipt=json.loads((ROOT/os.environ.get('INTEGRATIONS_IMAGE_RECEIPT','docs/verification/multihost/integrations-20261130-image-a.json')).read_text())
    output=ROOT/os.environ.get('INTEGRATIONS_ROLLOUT_RECEIPT','docs/verification/multihost/integrations-20261130-rollout-a.json')
    output.parent.mkdir(parents=True,exist_ok=True)
    services=os.environ.get('INTEGRATIONS_SERVICES',','.join(cutover.PORTS)).split(',')
    if not services or any(name not in cutover.PORTS for name in services):raise RuntimeError('INVALID_SERVICES')
    for relative,digest in receipt['sourceHashes'].items():
        if hashlib.sha256((ROOT/'backend'/relative).read_bytes()).hexdigest()!=digest:
            raise RuntimeError('REBUILD_IMAGE_BEFORE_ROLLOUT: '+relative)
    smtp={}
    if os.environ.get('INTEGRATIONS_APPLY_SMTP')=='true':
        import subprocess
        values=json.loads(subprocess.check_output(['node','-e',"process.stdout.write(JSON.stringify(require('dotenv').parse(require('fs').readFileSync(process.argv[1]))))",str(HERE/'secrets/smtp.env')],cwd=ROOT/'backend',text=True))
        smtp={key:value for key,value in values.items() if key.startswith('SMTP_')}
    client=Portainer();endpoint=next(e['Id'] for e in client.request('GET','/endpoints') if e.get('URL')=='unix:///var/run/docker.sock')
    image=client.docker(endpoint,'GET','/images/'+receipt['imageId']+'/json')
    if image['Architecture']!='arm64' or not receipt['runtimeHashesMatched']:raise RuntimeError('IMAGE_NOT_VERIFIED')
    inventory={c['Labels'].get('com.docker.compose.service'):c for c in client.containers(endpoint,'cinema-lan-a')}
    runid=datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')
    report={'checkedAt':datetime.now(timezone.utc).isoformat(),'node':'a','image':receipt['image'],'services':[],'externalNodes':'not_modified_in_this_run','bankProductionActivated':False}
    previous=[]
    for name in services:
        port=cutover.PORTS[name]
        old=client.inspect(endpoint,inventory[name]['Id'])
        cutover.save(HERE/'secrets'/('integrations-'+runid+'-'+name+'.json'),old)
        config=dict(old['Config']);config['Image']=receipt['imageId']
        expected_env=dict(value.split('=',1) for value in old['Config']['Env'] if '=' in value)
        if name in ('booking','notification'):expected_env.update(smtp)
        if os.environ.get('PERFORMANCE_LOCAL_ROUTING')=='true':expected_env.update(__import__('performance-config').app_overrides())
        config['Env']=[key+'='+value for key,value in expected_env.items()]
        config['HostConfig']=cutover.host_config(old)
        config['NetworkingConfig']={'EndpointsConfig':{network:{'Aliases':[a for a in details.get('Aliases') or [] if len(a)!=64]} for network,details in old['NetworkSettings']['Networks'].items()}}
        original=old['Name'].lstrip('/');backup=original+'-before-integrations-'+runid
        client.docker(endpoint,'POST','/containers/'+old['Id']+'/stop?t=30')
        client.docker(endpoint,'POST','/containers/'+old['Id']+'/rename?name='+backup)
        new=None
        try:
            new=client.docker(endpoint,'POST','/containers/create?name='+original,config)['Id']
            client.docker(endpoint,'POST','/containers/'+new+'/start')
            deadline=time.monotonic()+90
            while True:
                try:
                    with urllib.request.urlopen(f'http://{cutover.HOSTS["a"]}:{port}/ready',timeout=4) as r:
                        if r.status==200:break
                except Exception:
                    if time.monotonic()>deadline:raise RuntimeError('READY_CHECK_FAILED: '+name)
                    time.sleep(1)
            actual=client.inspect(endpoint,new)
            if actual['Image']!=receipt['imageId'] or dict(value.split('=',1) for value in actual['Config']['Env'] if '=' in value)!=expected_env:raise RuntimeError('RUNTIME_CONFIGURATION_CHANGED')
            report['services'].append({'service':name,'readyHTTP':200,'imageId':actual['Image'],'nonSMTPEnvironmentPreserved':os.environ.get('PERFORMANCE_LOCAL_ROUTING')!='true','databaseAndJWTEnvironmentPreserved':True,'localRoutingApplied':os.environ.get('PERFORMANCE_LOCAL_ROUTING')=='true','smtpConfigurationApplied':bool(smtp) and name in ('booking','notification'),'databaseReadiness':'ready'})
            previous.append(old['Id'])
            print(name+': new image running, /ready=200; runtime configuration verified',flush=True)
        except Exception:
            if new:client.docker(endpoint,'DELETE','/containers/'+new+'?force=true')
            client.docker(endpoint,'POST','/containers/'+old['Id']+'/rename?name='+original)
            client.docker(endpoint,'POST','/containers/'+old['Id']+'/start')
            raise
        finally:
            output.write_text(json.dumps(report,indent=2)+'\n')
    envfile=HERE/'.env';lines=envfile.read_text().splitlines()
    if os.environ.get('PERFORMANCE_LOCAL_ROUTING')=='true':
        patch=__import__('performance-config').env_overrides()
        lines=[line for line in lines if line.split('=',1)[0] not in patch]+[key+'='+value for key,value in patch.items()]
    envfile.write_text('\n'.join('BACKEND_IMAGE='+receipt['image'] if line.startswith('BACKEND_IMAGE=') else line for line in lines)+'\n');envfile.chmod(0o600)
    report['persistedImage']=True
    for identifier in previous:client.docker(endpoint,'DELETE','/containers/'+identifier)
    report['previousContainersRemoved']=True
    report['completedAt']=datetime.now(timezone.utc).isoformat()
    output.write_text(json.dumps(report,indent=2)+'\n')

if __name__=='__main__':run()
