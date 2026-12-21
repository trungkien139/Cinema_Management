"""Copy public handoff documentation/tools to existing B/C repositories.

No application replacement, secret updates or Docker provisioning. Originals
are backed up on each host before publishing files with verified hashes.
"""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path, PurePosixPath
import tarfile
import uuid
from portainer_control import Portainer

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
spec = importlib.util.spec_from_file_location('cutover', HERE / 'cutover-independent.py')
cutover = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cutover)


def run():
    paths = [ROOT / name for name in ['DEMO.md', 'system-review.md', 'docs/MULTIHOST_PLAN.md', 'docs/ADMIN_ANALYTICS.md', 'docs/PERFORMANCE.md', 'docs/verification/performance/check-ui.cjs', 'docs/verification/performance/admin-live.png', 'start-dev.sh', 'backend/scripts/verify-admin-rollout.js', 'backend/scripts/recover-booking-notification.js', 'backend/test/booking-email.test.js', 'backend/test/seat-overview.test.js', 'backend/scripts/benchmark-multihost.js', 'docs/verification/multihost/start-dev-status.json']]
    paths += [HERE / name for name in ['PROVIDERS.md', '.env.example', 'start-all.py', 'deploy-complete-remote.py', 'deploy-integrations-a.py', 'stage-startup-delta.py', 'performance-config.py', 'apply-performance-edge.py', 'nginx.conf.template','published_ports.py', 'repair-payment-port.ps1', 'repair-payment-port.js', 'PAYMENT_PORT_REPAIR.md', 'verify-complete-rollout.py', 'sync-handoff-files.py']]
    paths += list((ROOT / 'docs/verification/complete-rollout').glob('*.json'))
    paths += list((ROOT / 'docs/verification/admin-mail-fix').glob('*.json'))
    if os.environ.get('PUBLISH_PERFORMANCE_WEB')=='true':
        paths += [path for path in (ROOT/'frontend/web/dist').rglob('*') if path.is_file()]
    paths += list((ROOT/'docs/verification/performance').glob('*.json'))
    paths.sort(key=lambda path:str(path.relative_to(ROOT))=='frontend/web/dist/index.html')
    expected = {str(path.relative_to(ROOT)): hashlib.sha256(path.read_bytes()).hexdigest() for path in paths}
    client = Portainer()
    report = []
    for node, endpoint in [('b', 5), ('c', 4)]:
        rows = {c['Labels'].get('com.docker.compose.service'): c for c in client.containers(endpoint, 'cinema-lan-' + node)}
        pg = client.inspect(endpoint, rows['pg']['Id'])
        config = cutover.docker_host_path(next(m['Source'] for m in pg['Mounts'] if m['Destination'] == '/etc/patroni.yml')).rsplit('/', 1)[0]
        repo = str(PurePosixPath(config).parents[1])
        runid = 'handoff-' + uuid.uuid4().hex[:10]
        helper = client.docker(endpoint, 'POST', '/containers/create?name=cinema-' + runid, {
            'Image': rows['catalog']['ImageID'], 'User': '0', 'Cmd': ['node', '-e', 'setInterval(()=>{},1000)'],
            'HostConfig': {'Binds': [repo + ':/repo'], 'NetworkMode': 'none', 'Memory': 128 * 1024 * 1024}})['Id']
        try:
            client.docker(endpoint, 'POST', '/containers/' + helper + '/start')
            buffer = io.BytesIO()
            with tarfile.open(fileobj=buffer, mode='w') as tar:
                for path in paths:
                    data = path.read_bytes()
                    item = tarfile.TarInfo('handoff/' + str(path.relative_to(ROOT)))
                    item.size = len(data)
                    item.mode = 0o755 if path.suffix == '.sh' else 0o644
                    tar.addfile(item, io.BytesIO(data))
            client.docker(endpoint, 'PUT', '/containers/' + helper + '/archive?path=/tmp', buffer.getvalue(), raw=True, content_type='application/x-tar', timeout=90)
            code = "const f=require('fs'),p=require('path'),c=require('crypto'),expected=" + json.dumps(expected) + ",backup='/repo/infra/multihost/secrets/" + runid + "';for(const [name,digest]of Object.entries(expected)){const src=p.join('/tmp/handoff',name),dst=p.join('/repo',name),old=p.join(backup,name);if(c.createHash('sha256').update(f.readFileSync(src)).digest('hex')!==digest)throw Error('TRANSFER_HASH_MISMATCH');if(f.existsSync(dst)){f.mkdirSync(p.dirname(old),{recursive:true,mode:0o700});f.copyFileSync(dst,old);f.chmodSync(old,0o600);}f.mkdirSync(p.dirname(dst),{recursive:true});f.copyFileSync(src,dst+'.new');f.chmodSync(dst+'.new',name.endsWith('.sh')?0o755:0o644);f.renameSync(dst+'.new',dst);if(c.createHash('sha256').update(f.readFileSync(dst)).digest('hex')!==digest)throw Error('PUBLISHED_HASH_MISMATCH');}console.log(JSON.stringify({files:Object.keys(expected).length,hashesMatched:true}));"
            result = json.loads(client.exec(endpoint, helper, ['node', '-e', code]))
            report.append({'node': node, **result})
            print(json.dumps(report[-1]), flush=True)
        finally:
            client.docker(endpoint, 'DELETE', '/containers/' + helper + '?force=true')
    (ROOT / 'docs/verification/complete-rollout/handoff-sync.json').write_text(json.dumps(report, indent=2) + '\n')


if __name__ == '__main__':
    run()
