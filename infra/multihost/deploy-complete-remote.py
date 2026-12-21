"""Apply verified native backend, current web build, source and SMTP on B/C.
No database migrations, topology changes, or provider activation. Private rollback
snapshots stay under secrets; reports never contain credentials or customer data.
"""
import argparse
import base64
from datetime import datetime,timezone
import hashlib
import io
import tarfile
import importlib.util
import json
import os
from pathlib import Path,PurePosixPath
import time
import urllib.request
import uuid
from portainer_control import Portainer
HERE=Path(__file__).resolve().parent;ROOT=HERE.parents[1]
spec=importlib.util.spec_from_file_location('cutover',HERE/'cutover-independent.py');cutover=importlib.util.module_from_spec(spec);spec.loader.exec_module(cutover)
STAGE=r"""const f=require('fs'),p=require('path'),d=JSON.parse(f.readFileSync('/tmp/cinemax-deploy.json','utf8')),base='/repo',config=p.join(base,'infra/multihost'),backup=p.join(config,'secrets',d.id);f.mkdirSync(backup,{recursive:true,mode:0o700});
const save=(relative)=>{const target=p.join(base,relative),copy=p.join(backup,relative);if(f.existsSync(target)&&!f.existsSync(copy)){f.mkdirSync(p.dirname(copy),{recursive:true,mode:0o700});f.copyFileSync(target,copy);f.chmodSync(copy,0o600);}};
for(const relative of Object.keys(d.files)){if(relative.startsWith('/')||relative.split('/').includes('..'))throw Error('INVALID_RELATIVE_PATH');save(relative);const target=p.join(base,relative);f.mkdirSync(p.dirname(target),{recursive:true});f.writeFileSync(target+'.new',Buffer.from(d.files[relative],'base64'));f.renameSync(target+'.new',target);f.chmodSync(target,relative.endsWith('.sh')?0o755:0o644);}
save('infra/multihost/.env');let text=f.readFileSync(p.join(config,'.env'),'utf8');for(const [key,value]of Object.entries(d.envPatch)){const rx=new RegExp('^'+key+'=.*$','gm');text=rx.test(text)?text.replace(rx,key+'='+value):text+'\n'+key+'='+value+'\n';}f.writeFileSync(p.join(config,'.env'),text,{mode:0o600});f.chmodSync(p.join(config,'.env'),0o600);
save('infra/multihost/secrets/smtp.env');f.writeFileSync(p.join(config,'secrets/smtp.env'),d.smtp,{mode:0o600});f.chmodSync(p.join(config,'secrets/smtp.env'),0o600);
"""

def source_files():
    paths=[]
    for folder in ['backend/shared','backend/services','frontend/web/src','frontend/web/dist']:
        paths += [p for p in (ROOT/folder).rglob('*') if p.is_file() and 'node_modules' not in p.parts]
    paths += [ROOT/p for p in ['start-dev.sh','.gitignore','system-review.md','DEMO.md','docs/MULTIHOST_PLAN.md','docs/ADMIN_ANALYTICS.md','backend/scripts/check-providers.js','backend/scripts/test-smtp.js']]
    paths += [HERE/p for p in ['compose.yml','performance-config.py','nginx.conf.template','published_ports.py','start.sh','start.ps1','start-all.py','portainer_control.py','PROVIDERS.md','smtp.env.example','vnpay.env.example']]
    # Publish new index last, after its hashed assets exist.
    paths.sort(key=lambda p:str(p.relative_to(ROOT))=='frontend/web/dist/index.html')
    return {str(p.relative_to(ROOT)):base64.b64encode(p.read_bytes()).decode() for p in paths}

def run():
    parser=argparse.ArgumentParser();parser.add_argument('node',choices=['b','c']);args=parser.parse_args();node=args.node
    receipt=json.loads((ROOT/os.environ.get('COMPLETE_IMAGE_RECEIPT',f'docs/verification/complete-rollout/image-{node}.json')).read_text())
    for name,digest in receipt['sourceHashes'].items():
        if hashlib.sha256((ROOT/'backend'/name).read_bytes()).hexdigest()!=digest:raise RuntimeError('SOURCE_CHANGED_RESTAGE_IMAGE: '+name)
    smtp_file=HERE/'secrets/smtp.env'
    if smtp_file.stat().st_mode&0o077:raise RuntimeError('SMTP_SECRET_MUST_BE_PRIVATE')
    # Parse credentials without ever printing them.
    import subprocess
    smtp=json.loads(subprocess.check_output(['node','-e',"process.stdout.write(JSON.stringify(require('dotenv').parse(require('fs').readFileSync(process.argv[1]))))",str(smtp_file)],cwd=ROOT/'backend',text=True))
    smtp={k:v for k,v in smtp.items() if k.startswith('SMTP_')}
    p=Portainer();ep=p.environment('Cinema '+node.upper(),cutover.HOSTS[node]+':9001')
    image=p.docker(ep,'GET','/images/'+receipt['imageId']+'/json')
    if image['Architecture']!='amd64':raise RuntimeError('NATIVE_AMD64_IMAGE_REQUIRED')
    rows={c['Labels'].get('com.docker.compose.service'):c for c in p.containers(ep,'cinema-lan-'+node)}
    before={name:p.inspect(ep,rows[name]['Id']) for name in ['pg','gateway',*cutover.DOMAINS]}
    for name in cutover.DOMAINS:
        env=dict(v.split('=',1) for v in before[name]['Config']['Env'] if '=' in v)
        if env.get('INDEPENDENT_DATABASES')!='true' or not env['DATABASE_URL'].split('?',1)[0].endswith('/cinema_'+name):raise RuntimeError('EXPECTED_INDEPENDENT_DATABASE: '+name)
        if env.get('PAYMENT_PROVIDER')!='mock' or env.get('ALLOW_MOCK_PAYMENTS')!='true':raise RuntimeError('EXPECTED_MOCK_PROVIDER: '+name)
    directory=cutover.docker_host_path(next(m['Source'] for m in before['pg']['Mounts'] if m['Destination']=='/etc/patroni.yml')).rsplit('/',1)[0]
    repo=str(PurePosixPath(directory).parents[1])
    expected_dist=str(PurePosixPath(repo)/'frontend/web/dist')
    dist=cutover.docker_host_path(next(m['Source'] for m in before['gateway']['Mounts'] if m['Destination']=='/usr/share/nginx/html'))
    if dist.rstrip('/')!=expected_dist:raise RuntimeError('UNEXPECTED_FRONTEND_MOUNT_LAYOUT')
    runid='complete-'+uuid.uuid4().hex[:10]
    output=ROOT/os.environ.get('COMPLETE_ROLLOUT_RECEIPT',f'docs/verification/complete-rollout/rollout-{node}.json')
    report={'startedAt':datetime.now(timezone.utc).isoformat(),'node':node,'image':receipt['image'],'architecture':'amd64','services':[],'paymentProvider':'mock','databaseMigrations':False}
    def checkpoint():output.write_text(json.dumps(report,indent=2)+'\n')
    files=source_files()
    if os.environ.get('PERFORMANCE_LOCAL_ROUTING')=='true':
        files={name:data for name,data in files.items() if not name.startswith('frontend/web/dist/')}
    payload={'id':runid,'files':files,'smtp':smtp_file.read_text(),'envPatch':{'BACKEND_IMAGE':receipt['image'],'PAYMENT_PROVIDER':'mock','ALLOW_MOCK_PAYMENTS':'true'}}
    if os.environ.get('PERFORMANCE_LOCAL_ROUTING')=='true':
        from importlib import import_module
        payload['envPatch'].update(import_module('performance-config').env_overrides())
    # Docker env values have a kernel size limit. Transfer source and secrets in
    # a private tar entry to an isolated helper, not a giant environment variable.
    helper=p.docker(ep,'POST','/containers/create?name=cinema-complete-stage-'+uuid.uuid4().hex[:10],{'Image':receipt['imageId'],'User':'0','Cmd':['node','-e','setInterval(()=>{},1000)'],'HostConfig':{'Binds':[repo+':/repo'],'NetworkMode':'none','Memory':128*1024*1024}})['Id']
    try:
        p.docker(ep,'POST','/containers/'+helper+'/start')
        content=json.dumps(payload).encode();buffer=io.BytesIO()
        with tarfile.open(fileobj=buffer,mode='w') as archive:
            info=tarfile.TarInfo('cinemax-deploy.json');info.mode=0o600;info.size=len(content);archive.addfile(info,io.BytesIO(content))
        p.docker(ep,'PUT','/containers/'+helper+'/archive?path=/tmp',buffer.getvalue(),raw=True,content_type='application/x-tar',timeout=120)
        p.exec(ep,helper,['node','-e',STAGE])
    finally:p.docker(ep,'DELETE','/containers/'+helper+'?force=true')
    report['hostFilesBackedUpAndUpdated']=True;report['frontendPublished']=any(name.startswith('frontend/web/dist/') for name in files);report['sourceFileCount']=len(files);checkpoint()
    for name in cutover.DOMAINS:
        old=before[name];env=dict(v.split('=',1) for v in old['Config']['Env'] if '=' in v)
        overrides=smtp if name in ['booking','notification'] else {}
        wanted={**env,**overrides}
        if os.environ.get('PERFORMANCE_LOCAL_ROUTING')=='true':
            wanted.update(__import__('performance-config').app_overrides())
        cutover.save(HERE/'secrets'/(runid+'-'+node+'-'+name+'.json'),old)
        config=dict(old['Config']);config['Image']=receipt['imageId'];config['Env']=[k+'='+v for k,v in wanted.items()]
        config['HostConfig']=cutover.host_config(old);config['NetworkingConfig']={'EndpointsConfig':{network:{'Aliases':[a for a in info.get('Aliases') or [] if len(a)!=64]} for network,info in old['NetworkSettings']['Networks'].items()}}
        original=old['Name'].lstrip('/');new=None
        p.docker(ep,'POST','/containers/'+old['Id']+'/stop?t=40');p.docker(ep,'POST','/containers/'+old['Id']+'/rename?name='+original+'-before-'+runid)
        try:
            new=p.docker(ep,'POST','/containers/create?name='+original,config)['Id'];p.docker(ep,'POST','/containers/'+new+'/start')
            deadline=time.monotonic()+140
            while True:
                try:
                    with urllib.request.urlopen(f'http://{cutover.HOSTS[node]}:{cutover.PORTS[name]}/ready',timeout=5) as response:
                        if response.status==200:break
                except Exception:
                    if time.monotonic()>deadline:raise RuntimeError('READINESS_TIMEOUT: '+node+'/'+name)
                    time.sleep(2)
            actual=p.inspect(ep,new);values=dict(v.split('=',1) for v in actual['Config']['Env'] if '=' in v)
            if actual['Image']!=receipt['imageId'] or values!=wanted:raise RuntimeError('UNEXPECTED_RUNTIME_CHANGE')
            p.docker(ep,'DELETE','/containers/'+old['Id'])
            item={'service':name,'readyHTTP':200,'imageId':actual['Image'],'databaseAndNonSMTPEnvironmentPreserved':os.environ.get('PERFORMANCE_LOCAL_ROUTING')!='true','databaseAndJWTEnvironmentPreserved':True,'localRoutingApplied':os.environ.get('PERFORMANCE_LOCAL_ROUTING')=='true'}
            if name in ['booking','notification']:
                script="const e=require('./services/"+('booking-order' if name=='booking' else 'notification')+"/src/config/env');const t=require('./shared/smtp').createSmtpTransport(e);t.verify().then(()=>console.log(JSON.stringify({verified:true,displayName:e.smtpFrom.startsWith('CineMax <')}))).catch(e=>console.log(JSON.stringify({verified:false,errorCode:e.code||'SMTP_UNAVAILABLE'}))).finally(()=>t.close())"
                result=None
                for attempt in range(2):
                    result=json.loads(p.exec(ep,new,['node','-e',script]))
                    if result.get('verified'):break
                item['smtp']=result
            report['services'].append(item);checkpoint();print(node+'/'+name+': native image ready'+(' + SMTP verified' if item.get('smtp',{}).get('verified') else ''),flush=True)
        except Exception:
            # Per-instance rollback preserves its old image/config; no database rollback.
            if new:p.docker(ep,'DELETE','/containers/'+new+'?force=true')
            p.docker(ep,'POST','/containers/'+old['Id']+'/rename?name='+original);p.docker(ep,'POST','/containers/'+old['Id']+'/start');checkpoint();raise
    report['completedAt']=datetime.now(timezone.utc).isoformat();checkpoint()

if __name__=='__main__':run()
