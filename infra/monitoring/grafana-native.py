"""Native macOS Grafana launcher. The Docker VM on A has only 4 GB RAM.
Uses the same private admin credentials and public provisioned dashboard.
"""
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import subprocess
import sys
import tarfile
HERE=Path(__file__).resolve().parent
VERSION='13.3.2'
SHA256='2b049cca6ab20cb810026da011ed27427870401b12d217fda94230817a223deb'
RUNTIME=HERE/'.runtime'
LABEL='org.cinemax.monitoring.grafana'

def prepare():
    if platform.system()!='Darwin' or platform.machine()!='arm64':raise RuntimeError('MAC_ARM64_ONLY')
    RUNTIME.mkdir(mode=0o700,exist_ok=True);RUNTIME.chmod(0o700)
    archive=RUNTIME/'grafana.tar.gz'
    if hashlib.sha256(archive.read_bytes()).hexdigest()!=SHA256:raise RuntimeError('OFFICIAL_ARCHIVE_CHECKSUM_MISMATCH')
    destination=RUNTIME/'distribution'
    if not destination.exists():
        destination.mkdir(mode=0o700)
        with tarfile.open(archive) as bundle:bundle.extractall(destination,filter='data')
    homes=list(destination.glob('*/bin/grafana'))
    if len(homes)!=1:raise RuntimeError('DISTRIBUTION_BINARY_NOT_FOUND')
    provision=HERE/'generated/grafana-native'
    for part in ['datasources','dashboards']:(provision/part).mkdir(parents=True,exist_ok=True)
    (provision/'datasources/prometheus.yml').write_text(json.dumps({'apiVersion':1,'datasources':[{'name':'CineMax Prometheus','uid':'cinema-prometheus','type':'prometheus','access':'proxy','url':'http://127.0.0.1:19090','isDefault':True,'editable':False}]}))
    (provision/'dashboards/provider.yml').write_text(json.dumps({'apiVersion':1,'providers':[{'name':'CineMax','folder':'CineMax','type':'file','disableDeletion':True,'options':{'path':str(HERE/'generated/grafana/dashboards/json')},'updateIntervalSeconds':30}]}))
    return homes[0]

def serve():
    os.umask(0o077)
    binary=prepare();cfg=dict(l.split('=',1) for l in (HERE/'.env').read_text().splitlines() if '=' in l)
    env=dict(os.environ)
    env.update({'GOMAXPROCS':'2','GOMEMLIMIT':'384MiB','GF_SERVER_HTTP_ADDR':'127.0.0.1','GF_SERVER_HTTP_PORT':'13000',
        'GF_SECURITY_ADMIN_USER':'cinema-monitor','GF_SECURITY_ADMIN_PASSWORD':cfg['GRAFANA_ADMIN_PASSWORD'],
        'GF_PATHS_DATA':str(RUNTIME/'data'),'GF_PATHS_LOGS':str(RUNTIME/'logs'),'GF_PATHS_PLUGINS':str(RUNTIME/'plugins'),
        'GF_PATHS_PROVISIONING':str(HERE/'generated/grafana-native'),'GF_DATABASE_WAL':'true',
        'GF_USERS_ALLOW_SIGN_UP':'false','GF_AUTH_ANONYMOUS_ENABLED':'false','GF_ANALYTICS_REPORTING_ENABLED':'false',
        'GF_ANALYTICS_CHECK_FOR_UPDATES':'false','GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES':'false',
        'GF_PLUGINS_PREINSTALL_DISABLED':'true','GF_PLUGINS_PREINSTALL_AUTO_UPDATE':'false',
        'GF_PLUGINS_DISABLE_PLUGINS':'mysql,mssql,grafana-postgresql-datasource,elasticsearch,cloudwatch,stackdriver,jaeger,zipkin,tempo,loki,influxdb,opentsdb,graphite,grafana-azure-monitor-datasource,parca,pyroscope,grafana-pyroscope-datasource,grafana-testdata-datasource'})
    os.execve(str(binary),[str(binary),'server','--homepath',str(binary.parent.parent)],env)

def install():
    binary=prepare()
    target=Path.home()/'Library/LaunchAgents'/f'{LABEL}.plist';target.parent.mkdir(exist_ok=True)
    config={'Label':LABEL,'ProgramArguments':[sys.executable,str(Path(__file__).resolve()),'serve'],
        'WorkingDirectory':str(HERE),'RunAtLoad':True,'KeepAlive':True,'ThrottleInterval':20,'ProcessType':'Background',
        'StandardOutPath':str(RUNTIME/'grafana.stdout.log'),'StandardErrorPath':str(RUNTIME/'grafana.stderr.log')}
    target.write_bytes(plistlib.dumps(config));target.chmod(0o600)
    domain=f'gui/{os.getuid()}'
    existing=subprocess.run(['launchctl','print',domain+'/'+LABEL],capture_output=True)
    if existing.returncode==0:subprocess.run(['launchctl','bootout',domain+'/'+LABEL],check=True)
    subprocess.run(['launchctl','bootstrap',domain,str(target)],check=True)
    print('Native Grafana installed as '+LABEL+'; URL http://127.0.0.1:13000; credentials remain private.')

if __name__=='__main__':
    if len(sys.argv)!=2 or sys.argv[1] not in ['install','serve']:raise SystemExit('Usage: grafana-native.py install|serve')
    install() if sys.argv[1]=='install' else serve()
