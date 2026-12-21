"""Render public monitoring configuration and a private local Grafana password.
No external email receiver is enabled without SMTP credentials/recipient.
"""
import json
from pathlib import Path
import secrets
import re
import sys

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
sys.path.insert(0,str(ROOT/'infra/multihost'))
from published_ports import published_port
HOSTS={'a':'100.90.1.98','b':'100.89.119.61','c':'100.93.150.22'}
PORTS={'catalog':14006,'seat':14001,'booking':14003,'payment':14004,'notification':14005}


def write(name,value):
    p=HERE/'generated'/name;p.parent.mkdir(parents=True,exist_ok=True)
    p.write_text(json.dumps(value,indent=2)+'\n');p.chmod(0o644)


def render():
    source={}
    for line in (ROOT/'infra/multihost/.env').read_text().splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            key,value=line.split('=',1);source[key.strip()]=value.strip().strip('"').strip("'")
    env=HERE/'.env'
    if not env.exists():
        env.write_text('MONITOR_BACKEND_IMAGE='+source['BACKEND_IMAGE']+'\nGRAFANA_ADMIN_PASSWORD='+secrets.token_urlsafe(24)+'\n')
        env.chmod(0o600)
    modules={'http_2xx':{'prober':'http','timeout':'6s','http':{'method':'GET','valid_status_codes':[200],'preferred_ip_protocol':'ip4','follow_redirects':False}},
             'tcp_connect':{'prober':'tcp','timeout':'3s'},
             'shared_https':{'prober':'http','timeout':'6s','http':{'method':'GET','valid_status_codes':[200],
                 'preferred_ip_protocol':'ip4','headers':{'Host':'cinemax.tail411db8.ts.net'},
                 'tls_config':{'server_name':'cinemax.tail411db8.ts.net'}}}}
    write('blackbox/blackbox.yml',{'modules':modules})
    def targets(port,path,service=None):
        return [{'targets':[f'http://{ip}:{published_port(source,n,service) if service else port}{path}'],'labels':{'node':n,**({'service':service} if service else {})}} for n,ip in HOSTS.items()]
    def probe(job,groups,module='http_2xx'):
        return {'job_name':job,'metrics_path':'/probe','params':{'module':[module]},'static_configs':groups,
                'scrape_timeout':'9s','relabel_configs':[{'source_labels':['__address__'],'target_label':'__param_target'},
                {'source_labels':['__param_target'],'target_label':'instance'},{'target_label':'__address__','replacement':'blackbox:9115'}]}
    jobs=[{'job_name':'prometheus','static_configs':[{'targets':['prometheus:9090']}]},
          {'job_name':'alertmanager','static_configs':[{'targets':['alertmanager:9093']}]},
          {'job_name':'cinema-infrastructure','static_configs':[{'targets':['infrastructure:9818']}]},
          {'job_name':'cinema-app','scrape_timeout':'20s','static_configs':[
              {'targets':[f'{ip}:{published_port(source,node,service)}'],'labels':{'node':node,'service':service}}
              for node,ip in HOSTS.items() for service,port in PORTS.items()]},
          probe('cinema-live',[v for s,p in PORTS.items() for v in targets(p,'/live',s)]),
          probe('cinema-ready',[v for s,p in PORTS.items() for v in targets(p,'/ready',s)]),
          probe('cinema-host',targets(5174,'/health')),probe('cinema-etcd',targets(2379,'/health')),
          probe('cinema-pg-primary',targets(18080,'/primary')),
          probe('cinema-web',[{'targets':['https://100.123.128.10/health'],'labels':{'service':'shared-web'}}],'shared_https')]
    for service,port in [('redis',16379),('sentinel',26379),('kafka',29092)]:
        jobs.append(probe('cinema-tcp-'+service,[{'targets':[f'{ip}:{port}'],'labels':{'node':n}} for n,ip in HOSTS.items()],'tcp_connect'))
    write('prometheus/prometheus.yml',{'global':{'scrape_interval':'30s','evaluation_interval':'15s','external_labels':{'cluster':'cinemax-multihost'}},
          'rule_files':['/etc/prometheus/rules.yml'],'alerting':{'alertmanagers':[{'static_configs':[{'targets':['alertmanager:9093']}]}]},'scrape_configs':jobs})
    def rule(name,expr,summary,component='application',duration='1m',severity='critical'):
        return {'alert':name,'expr':expr,'for':duration,'labels':{'severity':severity,'component':component},
                'annotations':{'summary':summary,'runbook':'infra/monitoring/README.md'}}
    rules=[rule('CinemaProbeScrapeFailed','up{job=~"cinema-(live|ready|host|etcd|pg-primary|web|tcp-.*)"} == 0','Probe exporter scrape failed; target health is unknown','monitoring','1m'),
           rule('CinemaMetricsScrapeFailed','up{job=~"cinema-app|cinema-infrastructure"} == 0','Metrics endpoint unavailable on {{ $labels.node }}','monitoring','1m'),
           rule('CinemaHostDown','probe_success{job="cinema-host"} == 0','Web edge {{ $labels.node }} unreachable','host'),
           rule('CinemaQuorumAtRisk','sum(probe_success{job="cinema-host"}) < 2','Fewer than two hosts observable; check quorum/network','cluster','30s'),
           rule('CinemaEtcdUnhealthy','sum(probe_success{job="cinema-etcd"}) < 2','etcd health does not confirm a healthy quorum','database','30s'),
           rule('CinemaNoPrimaryObserved','sum(probe_success{job="cinema-pg-primary"}) == 0','No writable Patroni primary observed from monitor A','database','30s'),
           rule('CinemaMultiplePrimariesObserved','sum(probe_success{job="cinema-pg-primary"}) > 1','Multiple /primary endpoints return 200; inspect immediately','database','15s'),
           rule('CinemaServiceNotReady','probe_success{job="cinema-ready"} == 0','{{ $labels.service }} on {{ $labels.node }} not ready'),
           rule('CinemaSharedWebDown','probe_success{job="cinema-web"} == 0','Shared HTTPS endpoint unavailable','ingress','30s'),
           rule('CinemaKafkaInspectionFailed','cinema_kafka_inspection_success == 0','Kafka metadata/config could not be read','queue'),
           rule('CinemaKafkaUnderReplicated','cinema_kafka_partition_isr < cinema_kafka_partition_replicas','Kafka partition has fewer ISR replicas','queue','1m','warning'),
           rule('CinemaKafkaNotWritable','cinema_kafka_partition_writable == 0','Kafka partition below required ISR','queue'),
           rule('CinemaSentinelQuorumUnavailable','max(cinema_sentinel_quorum_ok) == 0','No Sentinel confirms sufficient quorum','cache'),
           rule('CinemaAsyncBacklog','cinema_async_oldest_seconds > 120','Old async work pending on {{ $labels.node }}','recovery','2m','warning'),
           rule('CinemaInfrastructurePollStale','time() - cinema_infra_last_poll_timestamp_seconds > 90','Infrastructure poll is stale','monitoring','1m')]
    write('prometheus/rules.yml',{'groups':[{'name':'cinemax','rules':rules}]})
    write('alertmanager/alertmanager.yml',{'global':{'resolve_timeout':'1m'},
          'route':{'receiver':'dashboard-only','group_by':['alertname','node','service'],'group_wait':'10s','group_interval':'1m','repeat_interval':'4h'},
          'receivers':[{'name':'dashboard-only'}],
          'inhibit_rules':[{'source_matchers':['alertname="CinemaHostDown"'],'target_matchers':['alertname="CinemaServiceNotReady"'],'equal':['node']}]})
    write('grafana/datasources/prometheus.yml',{'apiVersion':1,'datasources':[{'name':'CineMax Prometheus','uid':'cinema-prometheus','type':'prometheus','access':'proxy','url':'http://prometheus:9090','isDefault':True,'editable':False}]})
    write('grafana/dashboards/provider.yml',{'apiVersion':1,'providers':[{'name':'CineMax','folder':'CineMax','type':'file','disableDeletion':True,'options':{'path':'/etc/grafana/provisioning/dashboards/json'},'updateIntervalSeconds':30}]})
    panels=[]
    def panel(title,expr,kind='stat',x=0,y=0,w=8,h=5):
        # A failed scrape must not leave a previously healthy probe green for
        # Prometheus's lookback window. Stat panels query the current instant.
        expr=re.sub(r'probe_success\{([^}]+)\}',r'(probe_success{\1} and on(job,instance) (up{\1} == 1))',expr)
        panels.append({'id':len(panels)+1,'title':title,'type':kind,'gridPos':{'x':x,'y':y,'w':w,'h':h},
            'datasource':{'type':'prometheus','uid':'cinema-prometheus'},'targets':[{'expr':expr,'refId':'A','instant':kind=='stat','range':kind!='stat','legendFormat':'{{node}} {{service}}'}],
            'fieldConfig':{'defaults':{'unit':'short','noValue':'UNKNOWN','thresholds':{'mode':'absolute','steps':[{'color':'red','value':None},{'color':'green','value':1}]}},'overrides':[]},
            'options':{'reduceOptions':{'calcs':['lastNotNull'],'fields':'','values':False},'colorMode':'value','graphMode':'none'}})
    panel('Ready service instances / 15','sum(probe_success{job="cinema-ready"})',x=0)
    panel('Reachable host edges / 3','sum(probe_success{job="cinema-host"})',x=8)
    panel('Writable primary observed / 1','sum(probe_success{job="cinema-pg-primary"})',x=16)
    panel('Shared HTTPS reachable','probe_success{job="cinema-web"}',x=0,y=5)
    panel('etcd healthy endpoints / 3','sum(probe_success{job="cinema-etcd"})',x=8,y=5)
    panel('Firing alerts (before inhibition)','count(ALERTS{alertstate="firing"}) or vector(0)',x=16,y=5)
    panels[0]['fieldConfig']['defaults']['thresholds']['steps']=[{'color':'red','value':None},{'color':'orange','value':1},{'color':'green','value':15}]
    for index in [1,4]:
        panels[index]['fieldConfig']['defaults']['thresholds']['steps']=[{'color':'red','value':None},{'color':'orange','value':2},{'color':'green','value':3}]
    panels[2]['fieldConfig']['defaults']['thresholds']['steps']=[{'color':'red','value':None},{'color':'green','value':1},{'color':'red','value':2}]
    panels[5]['fieldConfig']['defaults']['thresholds']['steps']=[{'color':'green','value':None},{'color':'red','value':1}]
    panel('Application readiness by host/service','probe_success{job="cinema-ready"}','timeseries',0,10,12,8)
    panel('Redis primary / replica link','cinema_redis_replica_link_up','timeseries',12,10,12,8)
    panel('Kafka in-sync replicas per partition','cinema_kafka_partition_isr','timeseries',0,18,12,8)
    panel('Sentinel quorum checks','cinema_sentinel_quorum_ok','timeseries',12,18,12,8)
    panel('HTTP requests / second','sum by(node,service)(rate(cinema_http_requests_total{job="cinema-app",route!~"/metrics|/live|/ready"}[5m]))','timeseries',0,26,12,8)
    panel('Oldest pending async work (seconds)','cinema_async_oldest_seconds','timeseries',12,26,12,8)
    write('grafana/dashboards/json/cinemax.json',{'uid':'cinemax-multihost','title':'CineMax · Multi-host health','schemaVersion':39,'version':1,
          'timezone':'browser','refresh':'30s','time':{'from':'now-30m','to':'now'},'panels':panels,
          'links':[{'title':'Prometheus alerts','url':'http://localhost:19090/alerts','type':'link'},
                   {'title':'Alertmanager','url':'http://localhost:19093','type':'link'}]})
    print('Monitoring configuration rendered. Grafana credentials are in infra/monitoring/.env (private).')


if __name__=='__main__':render()
