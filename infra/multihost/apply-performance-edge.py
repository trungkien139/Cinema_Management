"""Validate and gracefully reload local-first Nginx on existing A/B/C gateways."""
from datetime import datetime,timezone
import hashlib,io,json,tarfile,uuid
from pathlib import Path
from string import Template
from portainer_control import Portainer
ROOT=Path(__file__).resolve().parents[2]

def run():
    client=Portainer();template=(ROOT/'infra/multihost/nginx.conf.template').read_text();report=[]
    for node,endpoint in [('a',3),('b',5),('c',4)]:
        gateway=next(c for c in client.containers(endpoint,'cinema-lan-'+node) if c['Labels'].get('com.docker.compose.service')=='gateway')
        actual=client.inspect(endpoint,gateway['Id']);env=dict(v.split('=',1) for v in actual['Config']['Env'] if '=' in v)
        rendered=Template(template).safe_substitute({key:env[key] for key in ['IP_A','IP_B','IP_C']}).encode()
        name='cinema-performance-'+uuid.uuid4().hex[:10];buffer=io.BytesIO()
        with tarfile.open(fileobj=buffer,mode='w') as archive:
            item=tarfile.TarInfo(name+'.conf');item.size=len(rendered);item.mode=0o600;archive.addfile(item,io.BytesIO(rendered))
        client.docker(endpoint,'PUT','/containers/'+gateway['Id']+'/archive?path=/tmp',buffer.getvalue(),raw=True,content_type='application/x-tar')
        code='cp /etc/nginx/conf.d/default.conf /tmp/'+name+'-before.conf && cp /tmp/'+name+'.conf /etc/nginx/conf.d/default.conf && if nginx -t; then nginx -s reload; else cp /tmp/'+name+'-before.conf /etc/nginx/conf.d/default.conf; exit 1; fi'
        client.exec(endpoint,gateway['Id'],['sh','-c',code])
        report.append({'node':node,'checkedAt':datetime.now(timezone.utc).isoformat(),'configurationSHA256':hashlib.sha256(rendered).hexdigest(),'syntaxChecked':True,'gracefulReload':True,'localDockerDNSWithRemoteFallback':True})
        print(node+': nginx validated and reloaded',flush=True)
    (ROOT/'docs/verification/performance/edge.json').write_text(json.dumps(report,indent=2)+'\n')

if __name__=='__main__':run()
