"""Prepare/activate isolated Tailscale Service hosts through Portainer.

Preparation never starts a node or changes the application/database stack.
Activation requires a reusable, preauthorized, tagged AUTH key from the owner.
No Tailscale API/admin key is accepted here. Keys never enter reports or the
entry container environment; an ephemeral helper writes the private key file.
"""
import argparse
from datetime import datetime, timezone
import getpass
import hashlib
import json
import os
from pathlib import Path
import sys
import time
import urllib.parse
import urllib.request
from portainer_control import Portainer, PortainerAuthenticationError

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
IMAGE = 'tailscale/tailscale:v1.104.7'
IPS = {'a':'100.90.1.98','b':'100.89.119.61','c':'100.93.150.22'}
URL = 'https://cinemax.tail411db8.ts.net'
FILES = ['serve.json','entrypoint.sh']
WRITE = """const fs=require('fs');const data=JSON.parse(process.env.CINEMA_ENTRY_FILES);
for(const [name,text] of Object.entries(data)) {
 const path='/config/'+name;fs.writeFileSync(path+'.tmp',text,{mode:name==='authkey'?0o600:0o644});
 fs.renameSync(path+'.tmp',path);
}"""


def inventory(client, endpoints, node):
    endpoint = next(e['Id'] for e in endpoints if
        (node=='a' and e.get('URL')=='unix:///var/run/docker.sock') or
        (node!='a' and IPS[node]+':9001' in e.get('URL','')))
    items = {r['Labels']['com.docker.compose.service']:client.inspect(endpoint,r['Id'])
             for r in client.containers(endpoint,'cinema-lan-'+node)}
    # The isolated node reaches HAProxy over Docker DNS, not another tailnet hop.
    networks = items['haproxy']['NetworkSettings']['Networks']
    network = next((name for name,v in networks.items() if 'haproxy' in (v.get('Aliases') or [])),None)
    if not network: raise RuntimeError('HAProxy network alias missing on '+node)
    return endpoint,items,network


def definition(node, network):
    return {
        'Image':IMAGE,'Entrypoint':['sh','/config/entrypoint.sh'],'Cmd':[],
        'Env':['TS_USERSPACE=true','TS_AUTH_ONCE=true','TS_ACCEPT_DNS=false',
               'TS_AUTHKEY=file:/config/authkey','TS_HOSTNAME=cinemax-entry-'+node,
               'TS_STATE_DIR=/var/lib/tailscale','TS_SERVE_CONFIG=/config/serve.json',
               'TS_EXTRA_ARGS=--advertise-tags=tag:cinemax-entry',
               'TS_EXPERIMENTAL_SERVICE_AUTO_ADVERTISEMENT=false'],
        'Labels':{'com.docker.compose.project':'cinema-entry-'+node,
                  'com.docker.compose.service':'entry','io.cinemax.component':'stable-entry'},
        'HostConfig':{'NetworkMode':network,'RestartPolicy':{'Name':'unless-stopped'},
                      'Memory':160*1024*1024,'MemorySwap':320*1024*1024,
                      'Binds':['cinema-entry-'+node+'-config:/config:ro',
                               'cinema-entry-'+node+'-state:/var/lib/tailscale']},
        'StopTimeout':15,
    }


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['prepare','activate','status','login'])
    parser.add_argument('--auth-key-file',type=Path)
    parser.add_argument('--portainer-user',help='Override PORTAINER_USER (default: admin)')
    parser.add_argument('--portainer-url',help='Portainer API URL, e.g. https://localhost:9443/api')
    parser.add_argument('--prompt-password',action='store_true',
                        help='Prompt again, ignoring an existing PORTAINER_PASSWORD')
    args = parser.parse_args()
    auth = None
    if args.action=='activate':
        if not args.auth_key_file: parser.error('activate requires --auth-key-file (local private file)')
        if args.auth_key_file.stat().st_mode & 0o077:
            parser.error('Auth key file must be private: chmod 600 <file>')
        auth = args.auth_key_file.read_text().strip()
        if not auth.startswith('tskey-auth-') or any(c.isspace() for c in auth):
            parser.error('Expected an AUTH key; not an API/OAuth key')
    if args.portainer_user is not None: os.environ['PORTAINER_USER']=args.portainer_user
    if args.portainer_url is not None: os.environ['PORTAINER_URL']=args.portainer_url
    source='interactive prompt' if args.prompt_password or not os.environ.get('PORTAINER_PASSWORD') else 'PORTAINER_PASSWORD environment variable'
    print('Portainer: '+os.environ.get('PORTAINER_URL','https://localhost:9443/api')+
          '; user='+os.environ.get('PORTAINER_USER','admin')+'; password source='+source,flush=True)
    if args.prompt_password or not os.environ.get('PORTAINER_PASSWORD'):
        os.environ['PORTAINER_PASSWORD']=getpass.getpass('Portainer password: ')
    client = Portainer()
    if args.action=='login':
        print('Portainer authentication succeeded. No Docker/Agent operations performed.')
        return 0
    endpoints=client.request('GET','/endpoints')
    report={'startedAt':datetime.now(timezone.utc).isoformat(),'action':args.action,
            'intendedUrl':URL,'activated':False,'urlVerified':False,'nodes':[]}
    output=ROOT/'docs/verification/multihost'/('entry-'+args.action+'.json')
    files={name:(HERE/'entry'/name).read_text() for name in FILES}
    for node in IPS:
        endpoint,items,network = inventory(client,endpoints,node)
        name='cinema-entry-'+node+'-1'
        existing=client.containers(endpoint,'cinema-entry-'+node)
        matches=[r for r in existing if name in [s.lstrip('/') for s in r['Names']]]
        if len(matches)>1: raise RuntimeError('Ambiguous entry container on '+node)
        row={'node':node,'project':'cinema-entry-'+node,'network':network}
        try:
            if args.action=='prepare':
                # Do not replace a running entry or silently modify its config.
                if matches:
                    row['state']=matches[0]['State'];row['alreadyExists']=True
                    old=client.inspect(endpoint,matches[0]['Id'])
                    if old['Config'].get('Labels',{}).get('io.cinemax.component')!='stable-entry':
                        raise RuntimeError('Container name belongs to another deployment')
                    if old['State']['Status']=='created':
                        client.one_off(endpoint,items['catalog']['Config']['Image'],
                            ['cinema-entry-'+node+'-config:/config'],['node','-e',WRITE],
                            ['CINEMA_ENTRY_FILES='+json.dumps(files)])
                else:
                    try: client.docker(endpoint,'GET','/images/'+urllib.parse.quote(IMAGE,safe='/:')+'/json')
                    except RuntimeError as error:
                        if 'HTTP 404' not in str(error):raise
                        data=client.docker(endpoint,'POST','/images/create?fromImage='+urllib.parse.quote(IMAGE,safe=''),raw=True,timeout=240)
                        for line in data.decode().splitlines():
                            event=json.loads(line)
                            if 'error' in event:raise RuntimeError('Image pull failed on '+node)
                    for kind in ['config','state']:
                        client.docker(endpoint,'POST','/volumes/create',{'Name':'cinema-entry-'+node+'-'+kind})
                    client.one_off(endpoint,items['catalog']['Config']['Image'],
                        ['cinema-entry-'+node+'-config:/config'],['node','-e',WRITE],
                        ['CINEMA_ENTRY_FILES='+json.dumps(files)])
                    client.docker(endpoint,'POST','/containers/create?name='+name,definition(node,network))
                    row['state']='created';row['started']=False
                # Verify backend reachability using the actual Tailscale image,
                # without login, ports, node registration or app mutations.
                probe=client.docker(endpoint,'POST','/containers/create',{
                    'Image':IMAGE,'Entrypoint':['sh','-c'],
                    'Cmd':['wget -q -T 5 -O- http://haproxy:8080/health'],
                    'HostConfig':{'NetworkMode':network,'Memory':32*1024*1024}})['Id']
                try:
                    client.docker(endpoint,'POST','/containers/'+probe+'/start')
                    status=client.docker(endpoint,'POST','/containers/'+probe+'/wait?condition=not-running')
                    if status['StatusCode']!=0:raise RuntimeError('Entry cannot reach local HAProxy')
                    row['backendReachable']=True
                finally: client.docker(endpoint,'DELETE','/containers/'+probe+'?force=true')
                row['configurationSHA256']={k:hashlib.sha256(v.encode()).hexdigest() for k,v in files.items()}
            else:
                if not matches:raise RuntimeError('Run prepare first on '+node)
                cid=matches[0]['Id'];state=client.inspect(endpoint,cid)['State']
                if args.action=='activate' and not state['Running']:
                    client.one_off(endpoint,items['catalog']['Config']['Image'],
                        ['cinema-entry-'+node+'-config:/config'],['node','-e',WRITE],
                        ['CINEMA_ENTRY_FILES='+json.dumps({'authkey':auth+'\n'})])
                    client.docker(endpoint,'POST','/containers/'+cid+'/start')
                    deadline=time.monotonic()+90
                    while time.monotonic()<deadline:
                        try:
                            ts=json.loads(client.exec(endpoint,cid,['tailscale','status','--json']))
                            if ts.get('BackendState')=='Running':break
                        except RuntimeError:pass
                        time.sleep(3)
                    else:raise RuntimeError('Tailscale node did not authenticate on '+node)
                state=client.inspect(endpoint,cid)['State'];row['state']=state['Status']
                if state['Running']:
                    ts=json.loads(client.exec(endpoint,cid,['tailscale','status','--json']))
                    suffix=ts.get('CurrentTailnet',{}).get('MagicDNSSuffix')
                    if suffix!='tail411db8.ts.net':
                        if args.action=='activate':client.docker(endpoint,'POST','/containers/'+cid+'/stop?t=10')
                        raise RuntimeError('Unexpected tailnet on '+node)
                    row['tailscaleState']=ts.get('BackendState')
                    row['tags']=ts.get('Self',{}).get('Tags',[])
                    if args.action=='activate' and 'tag:cinemax-entry' not in row['tags']:
                        client.docker(endpoint,'POST','/containers/'+cid+'/stop?t=10')
                        raise RuntimeError('Required service-host identity tag missing on '+node)
                    row['serviceHostStatus']=ts.get('Self',{}).get('CapMap',{}).get('service-host')
                row['serviceAdvertisementPresent']=bool(row.get('serviceHostStatus'))
            row['passed']=True
        except Exception as error:
            # Never print container env, authentication output or submitted key.
            row['passed']=False;row['errorType']=type(error).__name__
            report['nodes'].append(row);output.write_text(json.dumps(report,indent=2)+'\n')
            print(node.upper()+': failed ('+type(error).__name__+'); inspect host prerequisites.',flush=True)
            raise
        report['nodes'].append(row);output.write_text(json.dumps(report,indent=2)+'\n')
        print(node.upper()+': '+row['state']+'; '+('backend checked' if args.action=='prepare' else 'status recorded'),flush=True)
    report['completedAt']=datetime.now(timezone.utc).isoformat()
    report['passed']=all(r['passed'] for r in report['nodes'])
    report['activated']=all(r.get('tailscaleState')=='Running' for r in report['nodes'])
    if report['activated']:
        try:
            with urllib.request.urlopen(URL+'/health',timeout=15) as response:
                report['urlVerified']=response.status==200
                report['gateway']=response.headers.get('X-Gateway')
        except Exception as error:report['urlErrorType']=type(error).__name__
    report['pending']=('HTTPS reachable; see entry-flow/entry-browser/entry-failover evidence for acceptance scope.'
        if report['urlVerified'] else 'Check owner service definition, HTTPS/access policy and host approval, then verify URL/failover.')
    output.write_text(json.dumps(report,indent=2)+'\n')
    return 0 if report['passed'] else 1


if __name__=='__main__':
    try: raise SystemExit(run())
    except PortainerAuthenticationError as error:
        print(str(error),file=sys.stderr)
        raise SystemExit(2) from None
    except RuntimeError as error:
        print(str(error),file=sys.stderr)
        raise SystemExit(1) from None
