"""Redacted, read-only monitoring acceptance snapshot. No notifications are sent."""
from pathlib import Path
from datetime import datetime,timezone
import base64
import concurrent.futures
import json
import urllib.request
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]

def run():
    cfg=dict(line.split('=',1) for line in (HERE/'.env').read_text().splitlines() if '=' in line)
    auth={'Authorization':'Basic '+base64.b64encode(('cinema-monitor:'+cfg['GRAFANA_ADMIN_PASSWORD']).encode()).decode()}
    checks={'grafanaHealth':(13000,'/api/health',{}),'dashboard':(13000,'/api/dashboards/uid/cinemax-multihost',auth),
        'datasource':(13000,'/api/datasources/uid/cinema-prometheus/health',auth),
        'targets':(19090,'/api/v1/targets',{}),'prometheusAlerts':(19090,'/api/v1/alerts',{}),
        'alertmanagerAlerts':(19093,'/api/v2/alerts',{})}
    def read(item):
        name,(port,path,headers)=item
        try:
            with urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{port}{path}',headers=headers),timeout=12) as response:data=json.load(response)
            if name=='dashboard':data={'uid':data['dashboard']['uid'],'title':data['dashboard']['title'],'panels':len(data['dashboard']['panels'])}
            elif name=='targets':data=[{'labels':t['labels'],'health':t['health'],'lastError':t['lastError'],'lastScrape':t['lastScrape']} for t in data['data']['activeTargets']]
            elif name=='prometheusAlerts':data=data['data']['alerts']
            return name,{'ok':True,'data':data}
        except Exception as error:return name,{'ok':False,'error':str(error)}
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:result=dict(pool.map(read,checks.items()))
    report={'checkedAt':datetime.now(timezone.utc).isoformat(),'monitorNode':'a','grafanaRuntime':'macos-launchagent','monitoringHA':False,'externalAlertDeliveryConfigured':False,'checks':result}
    accepted=all(c['ok'] for c in result.values()) and result['dashboard'].get('data',{}).get('panels')==12 and result['datasource'].get('data',{}).get('status')=='OK'
    report['interfacesAccepted']=accepted
    target=ROOT/'docs/verification/multihost/integrations-20261130-monitoring.json'
    target.write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps({'interfacesAccepted':accepted,'checks':{k:v['ok'] for k,v in result.items()},'receipt':str(target.relative_to(ROOT))}))
    return 0 if accepted else 1

if __name__=='__main__':raise SystemExit(run())
