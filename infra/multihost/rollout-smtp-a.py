"""Apply the private SMTP config to Booking and Notification on A only.
Preserves image, DB/JWT/internal-service configuration and mock payments.
Does not send email or modify application data. B/C require a later rollout.
"""
from datetime import datetime,timezone
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import time
import urllib.request
import uuid
from portainer_control import Portainer
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
spec=importlib.util.spec_from_file_location('cutover',HERE/'cutover-independent.py')
cutover=importlib.util.module_from_spec(spec);spec.loader.exec_module(cutover)
KEYS={'SMTP_HOST','SMTP_PORT','SMTP_USER','SMTP_PASS','SMTP_FROM','SMTP_SECURE','SMTP_REQUIRE_TLS','SMTP_TLS_SERVERNAME'}

def run():
    secret=HERE/'secrets/smtp.env'
    if secret.stat().st_mode&0o077:raise RuntimeError('SMTP_SECRET_MUST_BE_PRIVATE')
    values=json.loads(subprocess.check_output(['node','-e',"process.stdout.write(JSON.stringify(require('dotenv').parse(require('fs').readFileSync(process.argv[1]))))",str(secret)],cwd=ROOT/'backend',text=True))
    overrides={k:v for k,v in values.items() if k in KEYS}
    if not all(overrides.get(k) for k in ['SMTP_HOST','SMTP_USER','SMTP_PASS','SMTP_FROM']):raise RuntimeError('SMTP_CONFIG_INCOMPLETE')
    client=Portainer();ep=next(e['Id'] for e in client.request('GET','/endpoints') if e.get('URL')=='unix:///var/run/docker.sock')
    rows={c['Labels'].get('com.docker.compose.service'):c for c in client.containers(ep,'cinema-lan-a')}
    before={name:client.inspect(ep,rows[name]['Id']) for name in ['booking','notification','payment']}
    for name,old in before.items():
        env=dict(v.split('=',1) for v in old['Config']['Env'] if '=' in v)
        if env.get('PAYMENT_PROVIDER')!='mock' or env.get('ALLOW_MOCK_PAYMENTS')!='true':raise RuntimeError('EXPECTED_MOCK_PROVIDER: '+name)
    runid='smtp-'+uuid.uuid4().hex[:10]
    report={'startedAt':datetime.now(timezone.utc).isoformat(),'node':'a','paymentProvider':'mock','services':[],'pendingNodes':['b','c'],'emailSent':False,'businessReadinessAccepted':False}
    out=ROOT/'docs/verification/multihost/smtp-rollout-a.json'
    for name,port in [('booking',14003),('notification',14005)]:
        old=before[name];previous=dict(v.split('=',1) for v in old['Config']['Env'] if '=' in v)
        cutover.save(HERE/'secrets'/(runid+'-'+name+'.json'),old)
        replaced=None
        try:
            if any(previous.get(k)!=v for k,v in overrides.items()):
                replaced=cutover.replace_container(client,ep,old,overrides,runid)
                client.docker(ep,'POST','/containers/'+replaced['newId']+'/start')
            currentId=replaced['newId'] if replaced else old['Id']
            deadline=time.monotonic()+90
            while True:
                try:
                    with urllib.request.urlopen(f'http://100.90.1.98:{port}/live',timeout=3) as r:
                        if r.status==200:break
                except Exception:
                    if time.monotonic()>deadline:raise RuntimeError('LIVE_CHECK_FAILED: '+name)
                    time.sleep(1)
            current=client.inspect(ep,currentId);actual=dict(v.split('=',1) for v in current['Config']['Env'] if '=' in v)
            if current['Image']!=old['Image'] or actual!={**previous,**overrides}:raise RuntimeError('UNEXPECTED_RUNTIME_CHANGE: '+name)
            verify="const e=require('./services/"+('booking-order' if name=='booking' else 'notification')+"/src/config/env');const t=require('./shared/smtp').createSmtpTransport(e);if(!t)process.exit(2);t.verify().then(()=>console.log(JSON.stringify({authenticationVerified:true}))).catch(x=>{console.error(x.code||'SMTP_VERIFY_FAILED');process.exitCode=1}).finally(()=>t.close())"
            result=json.loads(client.exec(ep,currentId,['node','-e',verify]))
            if not result['authenticationVerified']:raise RuntimeError('SMTP_AUTH_FAILED: '+name)
            if replaced:client.docker(ep,'DELETE','/containers/'+old['Id'])
            report['services'].append({'service':name,'liveHTTP':200,'smtpAuthenticationVerifiedFromContainer':True,'nonSMTPEnvironmentAndImagePreserved':True,'recreated':bool(replaced)})
            print(name+': SMTP configured and authenticated from container; mock payments preserved.',flush=True)
        except Exception:
            if replaced:
                client.docker(ep,'DELETE','/containers/'+replaced['newId']+'?force=true')
                client.docker(ep,'POST','/containers/'+old['Id']+'/rename?name='+old['Name'].lstrip('/'))
                client.docker(ep,'POST','/containers/'+old['Id']+'/start')
            raise
        finally:out.write_text(json.dumps(report,indent=2)+'\n')
    report['completedAt']=datetime.now(timezone.utc).isoformat();out.write_text(json.dumps(report,indent=2)+'\n')

if __name__=='__main__':run()
