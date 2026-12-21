"""Opt-in isolated HAProxy regression: slow healthy primary and real demotion.

HA_PROXY_DOCKER_TEST=1 python3 -m unittest discover -s infra/multihost -p test_haproxy_health.py
Uses fake HTTP/TCP peers on the host, never connects to production PostgreSQL.
"""
import http.server
import os
from pathlib import Path
import re
import socket
import socketserver
import subprocess
import tempfile
import threading
import time
import unittest
import uuid


@unittest.skipUnless(os.environ.get('HA_PROXY_DOCKER_TEST') == '1', 'explicit Docker fixture required')
class ProxyHealthTest(unittest.TestCase):
    def test_slow_primary_remains_eligible_but_demoted_and_unavailable_nodes_do_not(self):
        peers = {}; servers = []; containers = []
        class TCP(socketserver.ThreadingTCPServer):
            allow_reuse_address = True
            daemon_threads = True
        def serve(server):
            servers.append(server)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            return server.server_address[1]
        try:
            for name in ['a', 'b', 'c']:
                state = {'primary': name == 'a', 'delay': 3.2 if name == 'a' else 0}
                def handler(name=name, state=state):
                    class HTTP(http.server.BaseHTTPRequestHandler):
                        def do_HEAD(self):
                            time.sleep(state['delay'])
                            self.send_response(200 if state['primary'] and self.path == '/primary' else 503)
                            self.end_headers()
                        do_GET = do_HEAD
                        def log_message(self, *_): pass
                    class Wire(socketserver.BaseRequestHandler):
                        def handle(self): self.request.sendall(name.encode())
                    return HTTP, Wire
                http_handler, wire_handler = handler()
                hp = serve(http.server.ThreadingHTTPServer(('0.0.0.0', 0), http_handler))
                tp = serve(TCP(('0.0.0.0', 0), wire_handler))
                peers[name] = {'state': state, 'http': hp, 'tcp': tp}
            source = Path(__file__).with_name('haproxy.cfg').read_text()
            # Exercise exactly the production SQL health directives, not web peers.
            source = source.split('# Public web:')[0]
            source = re.sub(r'(?m)^  server pg-([abc]) .+$', lambda m:
                '  server pg-' + m[1] + ' host.docker.internal:' + str(peers[m[1]]['tcp'])
                + ' check port ' + str(peers[m[1]]['http']), source)
            with tempfile.TemporaryDirectory() as directory:
                cfg = Path(directory) / 'haproxy.cfg'; cfg.write_text(source); cfg.chmod(0o644)
                name = 'cinema-health-fixture-' + uuid.uuid4().hex[:10]
                subprocess.run(['docker', 'run', '-d', '--rm', '--name', name, '--memory', '64m',
                    '-p', '127.0.0.1::6432', '-v', str(cfg) + ':/usr/local/etc/haproxy/haproxy.cfg:ro',
                    'haproxy:3.0-alpine'], check=True, capture_output=True, timeout=30)
                containers.append(name)
                address = subprocess.check_output(['docker','port',name,'6432/tcp'],text=True).strip()
                port = int(address.rsplit(':',1)[1])
                def target():
                    try:
                        with socket.create_connection(('127.0.0.1',port),timeout=2) as client:
                            client.settimeout(2); return client.recv(1).decode()
                    except OSError: return ''
                # HAProxy 3.0 starts servers unclassified; wait for standby
                # checks to finish before asserting steady-state routing.
                time.sleep(12)
                self.assertEqual([target() for _ in range(5)], ['a']*5)
                peers['a']['state']['primary'] = False
                peers['b']['state']['primary'] = True
                deadline = time.monotonic() + 40
                while time.monotonic() < deadline:
                    if [target() for _ in range(4)] == ['b']*4: break
                    time.sleep(1)
                else: self.fail('Demoted primary remained routable')
                peers['b']['state']['primary'] = False
                deadline = time.monotonic() + 25
                while time.monotonic() < deadline:
                    if target() == '': break
                    time.sleep(1)
                else: self.fail('A standby was still routed as writable')
                logs = subprocess.check_output(['docker','logs',name],stderr=subprocess.STDOUT,text=True)
                self.assertNotIn('Layer7 timeout', logs)
        finally:
            for name in containers:
                subprocess.run(['docker','stop','-t','1',name],capture_output=True,timeout=15)
            for server in servers:
                server.shutdown(); server.server_close()


if __name__ == '__main__': unittest.main()
