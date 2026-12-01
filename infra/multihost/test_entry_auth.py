"""Authentication input precedence and CLI rejection before Docker mutations."""
import contextlib
import http.server
import importlib.util
import io
import os
from pathlib import Path
import subprocess
import sys
import threading
import unittest
from unittest.mock import patch

SCRIPT=Path(__file__).with_name('deploy-entry.py')
spec=importlib.util.spec_from_file_location('entry_deploy_auth_test',SCRIPT)
entry=importlib.util.module_from_spec(spec);spec.loader.exec_module(entry)


class EntryAuthTests(unittest.TestCase):
    def test_login_check_does_not_contact_docker_or_remote_agents(self):
        with patch.dict(os.environ,{'PORTAINER_PASSWORD':'fixture-password'}), \
             patch.object(sys,'argv',[str(SCRIPT),'login']), \
             patch.object(entry,'Portainer') as factory, \
             contextlib.redirect_stdout(io.StringIO()):
            factory.return_value.request.side_effect=AssertionError('No operations after login')
            self.assertEqual(entry.run(),0)
            factory.assert_called_once()

    def test_explicit_prompt_overrides_stale_environment_and_explicit_target_wins(self):
        class StopBeforeNetwork(Exception):pass
        def check_credentials():
            self.assertEqual(os.environ['PORTAINER_PASSWORD'],'fresh-password')
            self.assertEqual(os.environ['PORTAINER_USER'],'admin')
            self.assertEqual(os.environ['PORTAINER_URL'],'https://localhost:9443/api')
            raise StopBeforeNetwork()
        with patch.dict(os.environ,{'PORTAINER_PASSWORD':'stale-password','PORTAINER_USER':'stale-user',
                                    'PORTAINER_URL':'https://old.invalid/api'}), \
             patch.object(sys,'argv',[str(SCRIPT),'status','--prompt-password','--portainer-user','admin',
                                      '--portainer-url','https://localhost:9443/api']), \
             patch.object(entry.getpass,'getpass',return_value='fresh-password') as prompt, \
             patch.object(entry,'Portainer',side_effect=check_credentials), \
             contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaises(StopBeforeNetwork):entry.run()
            prompt.assert_called_once()

    def test_cli_rejection_is_redacted_and_performs_no_docker_requests(self):
        paths=[]
        class API(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                paths.append(self.path)
                self.rfile.read(int(self.headers.get('Content-Length','0')))
                self.send_response(422);self.end_headers()
                self.wfile.write(b'{"message":"Invalid credentials"}')
            def log_message(self,*_):pass
        with http.server.ThreadingHTTPServer(('127.0.0.1',0),API) as server:
            worker=threading.Thread(target=server.serve_forever,daemon=True);worker.start()
            try:
                result=subprocess.run([sys.executable,str(SCRIPT),'status','--portainer-user','admin',
                    '--portainer-url',f'http://127.0.0.1:{server.server_port}/api'],
                    env={**os.environ,'PORTAINER_PASSWORD':'fixture-rejected-password'},
                    capture_output=True,text=True,timeout=10)
            finally:server.shutdown();worker.join(timeout=3)
        self.assertEqual(result.returncode,2)
        self.assertEqual(paths,['/api/auth'])
        self.assertIn('HTTP 422',result.stderr)
        self.assertNotIn('Traceback',result.stderr)
        self.assertNotIn('fixture-rejected-password',result.stdout+result.stderr)


if __name__=='__main__':unittest.main()
