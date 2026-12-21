"""Restart the existing multihost deployment; never bootstrap or reset data."""
import argparse
import concurrent.futures
from datetime import datetime,timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
from published_ports import published_port
PORTS={'catalog':14006,'seat':14001,'booking':14003,'payment':14004,'notification':14005}
ORDER=['etcd','pg','haproxy','redis','sentinel','kafka','catalog','seat','booking','payment','notification','gateway']
STATEFUL={'etcd','pg','redis','sentinel','kafka'}
HTTP=urllib.request.build_opener(urllib.request.ProxyHandler({}))

def say(message):print(message,flush=True)
def run(args,timeout=60,check=True):
    result=subprocess.run(args,cwd=ROOT,capture_output=True,text=True,timeout=timeout)
    if check and result.returncode:raise RuntimeError('Lệnh không thành công: '+' '.join(args[:3])+'. Kiểm tra log container tương ứng; cấu hình và volume được giữ nguyên.')
    return result

def config():
    if not (HERE/'.env').is_file():raise RuntimeError('Thiếu infra/multihost/.env; cần cấu hình multihost trước.')
    values={}
    for line in (HERE/'.env').read_text().splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            k,v=line.split('=',1);values[k.strip()]=v.strip().strip('"').strip("'")
    if values.get('NODE') not in ('a','b','c'):raise RuntimeError('NODE trong infra/multihost/.env không hợp lệ.')
    for key in ['NODE_IP','IP_A','IP_B','IP_C']:
        if not values.get(key):raise RuntimeError('Thiếu '+key+' trong .env.')
    return values

def probe(url,timeout=8):
    try:
        with HTTP.open(url,timeout=timeout) as response:
            body=response.read(32768).decode();code=response.status
    except urllib.error.HTTPError as error:code=error.code;body=error.read(32768).decode()
    except Exception:return {'http':None,'error':'UNREACHABLE'}
    try:body=json.loads(body)
    except ValueError:body=None
    return {'http':code,'body':body}

def snapshot(c):
    tasks={}
    for node in 'abc':
        ip=c['IP_'+node.upper()]
        for name,port,path in [('etcd',2379,'/health'),('patroni',18080,'/patroni'),('primary',18080,'/primary'),('web',5174,'/health')]:tasks[node+'/'+name]=f'http://{ip}:{port}{path}'
    for node in 'abc':
        for name,port in PORTS.items():tasks[node+'/'+name]=f'http://{c["IP_"+node.upper()]}:{published_port(c,node,name)}/ready'
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        values=list(pool.map(probe,tasks.values()))
    return dict(zip(tasks,values))

def inventory(project):
    raw=run(['docker','ps','-a','--filter','label=com.docker.compose.project='+project,'--format','{{json .}}'],timeout=15).stdout
    result={}
    for line in raw.splitlines():
        row=json.loads(line);labels=dict(item.split('=',1) for item in row.get('Labels','').split(',') if '=' in item)
        name=labels.get('com.docker.compose.service')
        if name:result[name]=row
    return result

def start_existing(project,names):
    existing=inventory(project)
    for name in names:
        row=existing.get(name)
        if not row:continue
        if row.get('State')=='restarting':say('  '+project+'/'+name+' đang tự khởi động lại; sẽ kiểm tra readiness.')
        elif row.get('State')!='running':run(['docker','start',row['ID']],timeout=45);say('  Đã bật '+project+'/'+name)
    return existing

def ensure_docker():
    if not shutil.which('docker'):raise RuntimeError('Chưa cài Docker Desktop.')
    try:
        if run(['docker','info','--format','{{.ServerVersion}}'],timeout=10,check=False).returncode==0:return
    except subprocess.TimeoutExpired:pass
    if sys.platform=='darwin':say('Đang mở Docker Desktop...');run(['open','-a','Docker'],timeout=10)
    for attempt in range(12):
        try:
            if run(['docker','info','--format','{{.ServerVersion}}'],timeout=5,check=False).returncode==0:return
        except subprocess.TimeoutExpired:pass
        if attempt%2==0:say('Chờ Docker daemon sẵn sàng...')
        time.sleep(5)
    raise RuntimeError('Docker chưa sẵn sàng; kiểm tra Docker Desktop.')

def remote_start(c):
    # Optional credentials come from the environment only. No interactive prompt.
    if not os.environ.get('PORTAINER_PASSWORD'):return
    from portainer_control import Portainer
    client=Portainer();endpoints=client.request('GET','/endpoints',timeout=10)
    for node in 'abc':
        if node==c['NODE']:continue
        ip=c['IP_'+node.upper()]
        endpoint=next((e for e in endpoints if ip+':9001' in e.get('URL','')),None)
        if not endpoint:continue
        try:
            from urllib.parse import quote
            filters=quote(json.dumps({'label':['com.docker.compose.project=cinema-lan-'+node]}))
            rows=client.docker(endpoint['Id'],'GET','/containers/json?all=true&filters='+filters,timeout=5)
            byname={r['Labels'].get('com.docker.compose.service'):r for r in rows}
            for name in ORDER:
                row=byname.get(name)
                if row and row.get('State') not in ('running','restarting'):client.docker(endpoint['Id'],'POST','/containers/'+row['Id']+'/start',timeout=30)
            say('  Đã yêu cầu khởi động các container hiện có trên '+node.upper())
        except Exception as error:say('  Chưa khởi động được '+node.upper()+' qua Agent ('+type(error).__name__+'); kiểm tra Docker/Tailscale trên máy đó.')

def start(c):
    ensure_docker();run(['docker','compose','version'],timeout=10)
    if shutil.which('tailscale') and sys.platform=='darwin':
        result=run(['tailscale','ip','-4'],timeout=8,check=False)
        if result.returncode or c['NODE_IP'] not in result.stdout:
            run(['open','-a','Tailscale'],timeout=10,check=False)
            raise RuntimeError('Tailscale chưa có IP '+c['NODE_IP']+'. Mở/kết nối Tailscale rồi chạy lại start-dev.sh.')
    if not (HERE/'haproxy.cfg').is_file():raise RuntimeError('Thiếu haproxy.cfg; không tạo container với bind mount trỏ vào thư mục rỗng.')
    current=inventory('cinema-lan-'+c['NODE'])
    missing=STATEFUL-set(current)
    if missing:raise RuntimeError('Thiếu container dữ liệu '+', '.join(sorted(missing))+'. Đây là lệnh khởi động cụm đã cấu hình, không tự bootstrap cụm mới.')
    if not (ROOT/'frontend/web/dist/index.html').is_file():
        say('Chưa có bản frontend; đang build...')
        if not shutil.which('npm'):raise RuntimeError('Cần npm để build frontend lần đầu.')
        if not (ROOT/'frontend/web/node_modules').is_dir():run(['npm','ci','--prefix','frontend/web'],timeout=300)
        run(['npm','run','build','--prefix','frontend/web'],timeout=180)
    say('Khởi động dữ liệu và năm API trên '+c['NODE'].upper()+'; giữ nguyên container/image/volume hiện có...')
    start_existing('cinema-lan-'+c['NODE'],ORDER)
    missingapps=[name for name in ORDER if name not in current and name not in STATEFUL]
    if missingapps:
        run(['docker','compose','--env-file',str(HERE/'.env'),'-f',str(HERE/'compose.yml'),'up','-d','--no-deps','--no-build','--no-recreate',*missingapps],timeout=90)
    start_existing('cinema-entry-'+c['NODE'],['entry'])
    if c['NODE']=='a':
        start_existing('cinema-monitoring',['prometheus','alertmanager','blackbox','infrastructure'])
        label='org.cinemax.monitoring.grafana'
        if sys.platform=='darwin' and (Path.home()/'Library/LaunchAgents'/f'{label}.plist').is_file():
            domain=f'gui/{os.getuid()}'
            found=run(['launchctl','print',domain+'/'+label],check=False,timeout=5)
            if found.returncode:run(['launchctl','bootstrap',domain,str(Path.home()/'Library/LaunchAgents'/f'{label}.plist')],timeout=10,check=False)
    try:remote_start(c)
    except Exception as error:say('Portainer chưa kết nối được ('+type(error).__name__+'); không ảnh hưởng dữ liệu cục bộ.')

def messaging(c):
    script="""const {Kafka,logLevel}=require('kafkajs'),Redis=require('ioredis');
    const timeout=setTimeout(()=>process.exit(2),10000);
    (async()=>{const kafka=new Kafka({clientId:'cinema-startup-check',brokers:process.env.KAFKA_BROKERS.split(','),logLevel:logLevel.NOTHING,connectionTimeout:1500,requestTimeout:2000,retry:{retries:0}}).admin();let kafkaReady=false;
    const sentinel=Promise.all(process.env.REDIS_SENTINELS.split(',').map(async address=>{const [host,port]=address.split(':');const r=new Redis({host,port:Number(port),lazyConnect:true,connectTimeout:1500,commandTimeout:1500,retryStrategy:null,maxRetriesPerRequest:0});r.on('error',()=>{});try{await r.connect();return String(await r.sentinel('ckquorum','cinema')).startsWith('OK ');}catch{return false;}finally{r.disconnect();}}));
    try{await kafka.connect();const d=await kafka.fetchTopicMetadata({topics:['cinema.notifications']});const parts=d.topics?.[0]?.partitions||[];kafkaReady=parts.length>0&&parts.every(p=>p.leader>=0&&p.isr.length>=2);}catch{}finally{await kafka.disconnect().catch(()=>{});}
    console.log(JSON.stringify({kafkaReady,sentinelQuorum:(await sentinel).some(Boolean)}));clearTimeout(timeout);
    })().catch(()=>process.exit(1));"""
    try:
        result=run(['docker','exec','cinema-lan-'+c['NODE']+'-notification-1','node','-e',script],timeout=14,check=False)
        if result.returncode==0:return json.loads(result.stdout)
    except (subprocess.TimeoutExpired,ValueError):pass
    return {'kafkaReady':False,'sentinelQuorum':False}

def describe(c,data):
    for node in 'abc':
        patroni=data[node+'/patroni'];body=patroni.get('body') or {}
        say(f"{node.upper()} {c['IP_'+node.upper()]}: etcd={data[node+'/etcd']['http'] or 'không truy cập được'}, PostgreSQL={body.get('role','không truy cập được')}/{body.get('state','unknown')}, web={data[node+'/web']['http'] or 'không truy cập được'}")
    for name in PORTS:
        row=data[c['NODE']+'/'+name];body=row.get('body') or {}
        say(f"  {name}: /ready={row['http'] or 'không truy cập được'}"+(' '+json.dumps(body.get('dependencies',{}),ensure_ascii=False) if row['http']!=200 else ''))

def ready(c,data):
    return sum(data[node+'/etcd']['http']==200 for node in 'abc')>=2 and sum(data[node+'/primary']['http']==200 for node in 'abc')==1 and all(data[c['NODE']+'/'+name]['http']==200 for name in PORTS) and data[c['NODE']+'/web']['http']==200

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--status',action='store_true');parser.add_argument('--wait',type=int,default=120)
    args=parser.parse_args()
    if not 0<=args.wait<=600:parser.error('--wait must be between 0 and 600')
    c=config()
    if not args.status:start(c)
    say('Kiểm tra quorum, PostgreSQL primary và readiness thực tế...')
    data=snapshot(c);deadline=time.monotonic()+args.wait
    # No amount of restarting A can elect a leader when both other members are absent.
    missingpeers=all(data[n+'/patroni']['http'] is None and data[n+'/etcd']['http'] is None for n in 'abc' if n!=c['NODE'])
    async_status=messaging(c) if ready(c,data) else {'status':'not_checked_until_database_and_apis_ready'}
    def accepted():return ready(c,data) and async_status.get('kafkaReady') and async_status.get('sentinelQuorum')
    while not args.status and not missingpeers and not accepted() and time.monotonic()<deadline:
        say('Đang chờ database/API/Kafka/Sentinel khôi phục; kiểm tra lại sau 5 giây...');time.sleep(5);data=snapshot(c)
        async_status=messaging(c) if ready(c,data) else {'status':'not_checked_until_database_and_apis_ready'}
    describe(c,data)
    say('Kafka/Sentinel: '+json.dumps(async_status,ensure_ascii=False))
    ready_count=sum(data[node+'/'+name]['http']==200 for node in 'abc' for name in PORTS)
    say(f'API sẵn sàng: {ready_count}/15 trên A/B/C.')
    pg_running=sum((data[node+'/patroni'].get('body') or {}).get('state')=='running' for node in 'abc')
    say(f'PostgreSQL đang chạy: {pg_running}/3; API ready không đồng nghĩa standby đã đồng bộ xong.')
    report={'postgresRunningMembers':pg_running,'readyInstances':ready_count,'expectedInstances':15,'checkedAt':datetime.now(timezone.utc).isoformat(),'profile':'multihost','node':c['NODE'],'ready':bool(accepted()),'messaging':async_status,'checks':data,'forcedPromotionOrDataReset':False}
    output=ROOT/'docs/verification/multihost/start-dev-status.json';output.parent.mkdir(parents=True,exist_ok=True);output.write_text(json.dumps(report,indent=2)+'\n')
    if not report['ready']:
        if missingpeers:say('SERVICE_NOT_READY: B/C chưa truy cập được; cần bật nguồn, Docker Desktop và Tailscale trên ít nhất một máy còn lại để khôi phục quorum. Để đủ ISR Kafka/15 app và demo, bật cả B/C.')
        else:say('SERVICE_NOT_READY: cụm chưa sẵn sàng. Kiểm tra etcd/Patroni/Redis và dependencies phía trên; không xóa volume hoặc ép promote.')
        say('Các container đã bật sẽ tự thử kết nối lại. Sau khi B/C lên, chạy lại ./start-dev.sh. Chi tiết: '+str(output.relative_to(ROOT)))
        return 2
    say('Web và năm API trên '+c['NODE'].upper()+' đã sẵn sàng. Web: '+c.get('FRONTEND_URL',f'http://{c["NODE_IP"]}:5174'))
    if pg_running<3:say('Ứng dụng có thể phục vụ qua primary nhưng dự phòng PostgreSQL đang suy giảm; chờ replica phục hồi trước khi demo HA.')
    if ready_count<15:say('Chưa đủ 15 API trên toàn cụm; xem biên bản trạng thái trước khi demo toàn bộ A/B/C.')
    say('Web trực tiếp máy này: http://'+c['NODE_IP']+':5174')
    return 0

if __name__=='__main__':
    try:raise SystemExit(main())
    except (RuntimeError,subprocess.TimeoutExpired) as error:
        say('Khởi động chưa hoàn tất: '+(str(error) if isinstance(error,RuntimeError) else 'Docker/lệnh hệ thống phản hồi quá thời gian. Không thay đổi dữ liệu.'));raise SystemExit(1)
