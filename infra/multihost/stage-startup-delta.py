"""Create a native B image using a small source delta over a verified cached base.

Never touches a production container. Package manifests/lock must match exactly;
all service/shared JS/JSON source hashes must match before committing the helper.
"""
from datetime import datetime, timezone
import getpass
import hashlib
import io
import json
import os
from pathlib import Path
import tarfile
import urllib.parse
import uuid
from portainer_control import Portainer

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TAG = 'cinema-backend:startup-20261129-v3-b-amd64'


def run():
    if not os.environ.get('PORTAINER_PASSWORD'):
        os.environ['PORTAINER_PASSWORD'] = getpass.getpass('Portainer password: ')
    client = Portainer()
    node = os.environ.get('STARTUP_DELTA_NODE', 'b')
    if node not in ('a', 'b', 'c'): raise ValueError('Invalid node')
    tag = os.environ.get('STARTUP_DELTA_IMAGE', TAG)
    if node == 'a':
        endpoint = next(e['Id'] for e in client.request('GET', '/endpoints') if e.get('URL') == 'unix:///var/run/docker.sock')
    else:
        ip = {'b': '100.89.119.61', 'c': '100.93.150.22'}[node]
        endpoint = client.environment('Cinema ' + node.upper(), ip + ':9001')
    containers = client.containers(endpoint, 'cinema-lan-' + node)
    old = client.inspect(endpoint, next(c['Id'] for c in containers
        if c['Labels'].get('com.docker.compose.service') == 'catalog'))
    base = client.docker(endpoint, 'GET', '/images/' + old['Image'] + '/json')
    if base['Architecture'] != ('arm64' if node == 'a' else 'amd64'):
        raise RuntimeError('EXPECTED_NATIVE_BASE')
    files = [ROOT / 'backend/package.json', ROOT / 'backend/package-lock.json']
    for directory in ['shared', 'services']:
        files += [p for p in (ROOT / 'backend' / directory).rglob('*')
                  if p.is_file() and p.suffix in ('.js', '.json') and 'node_modules' not in p.parts]
    contents = {str(p.relative_to(ROOT / 'backend')): p.read_bytes() for p in files}
    expected = {p: hashlib.sha256(data).hexdigest() for p, data in contents.items()}
    script = ('const fs=require("fs"),c=require("crypto");console.log(JSON.stringify(Object.fromEntries('
        + json.dumps(list(contents)) + '.map(p=>[p,fs.existsSync("/app/"+p)?c.createHash("sha256")'
        '.update(fs.readFileSync("/app/"+p)).digest("hex"):null]))))')
    helper = client.docker(endpoint, 'POST', '/containers/create?name=cinema-image-stage-' + node + '-' + uuid.uuid4().hex[:10], {
        'Image': old['Image'], 'Cmd': ['node', '-e', 'setInterval(()=>{},1000)'],
        'HostConfig': {'NetworkMode': 'none', 'Memory': 128 * 1024 * 1024}})['Id']
    try:
        client.docker(endpoint, 'POST', '/containers/' + helper + '/start')
        actual = json.loads(client.exec(endpoint, helper, ['node', '-e', script]))
        dependency_files = [p for p in contents if p.endswith('package.json') or p.endswith('package-lock.json')]
        manifests_script = ('const fs=require("fs");console.log(JSON.stringify(Object.fromEntries('
            + json.dumps(dependency_files) + '.map(p=>[p,JSON.parse(fs.readFileSync("/app/"+p))]))))')
        manifests = json.loads(client.exec(endpoint, helper, ['node', '-e', manifests_script]))
        for name in dependency_files:
            current, desired = manifests[name], json.loads(contents[name])
            # Ignore JSON whitespace/CRLF only. All fields and locked versions
            # must match exactly; a dependency change requires a full build.
            if current != desired:
                raise RuntimeError('DEPENDENCY_MISMATCH_REQUIRE_FULL_IMAGE_BUILD: ' + name)
        changed = [p for p in contents if actual[p] != expected[p]]
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode='w') as tar:
            for name in changed:
                item = tarfile.TarInfo(name); item.size = len(contents[name]); item.mode = 0o644
                tar.addfile(item, io.BytesIO(contents[name]))
        client.docker(endpoint, 'PUT', '/containers/' + helper + '/archive?path=/app',
                      buffer.getvalue(), raw=True, timeout=90, content_type='application/x-tar')
        if json.loads(client.exec(endpoint, helper, ['node', '-e', script])) != expected:
            raise RuntimeError('PATCHED_RUNTIME_HASH_MISMATCH')
        query = urllib.parse.urlencode({'container': helper, 'repo': tag.split(':')[0],
            'tag': tag.split(':')[1], 'pause': 'true', 'comment': 'Verified startup recovery delta; no dependency changes'})
        image = client.docker(endpoint, 'POST', '/commit?' + query, base['Config'], timeout=120)
        report = {'checkedAt': datetime.now(timezone.utc).isoformat(), 'node': node, 'image': tag,
                  'imageId': image['Id'], 'baseImage': old['Image'], 'architecture': base['Architecture'],
                  'dependencyManifestsMatched': True, 'runtimeHashesMatched': True,
                  'verifiedFiles': len(expected), 'patchedFiles': changed, 'transferBytes': buffer.tell(),
                  'sourceHashes': expected}
        receipt = Path(os.environ.get('STARTUP_DELTA_RECEIPT', str(ROOT / ('docs/verification/multihost/startup-rollout-delta-' + node + '.json'))))
        receipt.parent.mkdir(parents=True, exist_ok=True)
        receipt.write_text(json.dumps(report, indent=2) + '\n')
        print(json.dumps({k: v for k, v in report.items() if k != 'sourceHashes'}), flush=True)
    finally:
        client.docker(endpoint, 'DELETE', '/containers/' + helper + '?force=true')


if __name__ == '__main__':
    run()
