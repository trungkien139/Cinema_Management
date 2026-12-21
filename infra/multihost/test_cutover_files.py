import importlib.util
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('cutover', HERE / 'cutover-independent.py')
cutover = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cutover)


class CutoverFileTests(unittest.TestCase):
    def test_image_rollout_preserves_database_settings_and_secrets(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            original = ('NODE=c\nINDEPENDENT_DATABASES=true\n'
                        'BOOKING_DATABASE_NAME=cinema_booking\nJWT_SECRET=fixture-private\n'
                        'BACKEND_IMAGE=cinema-backend:old\n')
            (base / '.env').write_text(original)
            (base / '.env').chmod(0o600)
            payload = {'id': 'image-only', 'files': {}, 'onlyEnv': True,
                       'envPatch': {'BACKEND_IMAGE': 'cinema-backend:new'}}
            env = {**os.environ, 'CINEMA_CONFIG_DIRECTORY': directory,
                   'CINEMA_CUTOVER': json.dumps(payload)}
            subprocess.run(['node', str(HERE / 'stage-independent-config.js')], env=env, check=True)
            self.assertEqual((base / '.env').read_text(),
                             original.replace('cinema-backend:old', 'cinema-backend:new'))
            self.assertEqual(stat.S_IMODE((base / '.env').stat().st_mode), 0o600)

    def test_windows_bind_paths_are_converted_for_agent_linux_engine(self):
        self.assertEqual(cutover.docker_host_path(r'G:\\repo\\infra\\multihost\\haproxy.cfg'),
                         '/run/desktop/mnt/host/g/repo/infra/multihost/haproxy.cfg')
        self.assertEqual(cutover.docker_host_path('/Users/demo/haproxy.cfg'), '/Users/demo/haproxy.cfg')

    def test_private_backup_does_not_make_restored_haproxy_unreadable(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            originals = {'.env': 'NODE=b\nINDEPENDENT_DATABASES=false\nJWT_SECRET=fixture-private\n',
                         'haproxy.cfg': 'original config\n', 'start.sh': '#!/bin/sh\nexit 0\n'}
            modes = {'.env': 0o600, 'haproxy.cfg': 0o644, 'start.sh': 0o755}
            for name, content in originals.items():
                (base / name).write_text(content)
                (base / name).chmod(modes[name])
            payload = {'id': 'fixture', 'restore': False,
                       'files': {'haproxy.cfg': 'new config\n', 'start.sh': '#!/bin/sh\nexit 1\n'}}
            env = {**os.environ, 'CINEMA_CONFIG_DIRECTORY': directory, 'CINEMA_CUTOVER': json.dumps(payload)}
            subprocess.run(['node', str(HERE / 'stage-independent-config.js')], env=env, check=True)
            self.assertIn('INDEPENDENT_DATABASES=true', (base / '.env').read_text())
            self.assertIn('PAYMENT_DATABASE_NAME=cinema_payment', (base / '.env').read_text())
            self.assertEqual(stat.S_IMODE((base / 'haproxy.cfg').stat().st_mode), 0o644)
            self.assertEqual(stat.S_IMODE((base / 'secrets/database-split-fixture/haproxy.cfg').stat().st_mode), 0o600)
            payload['restore'] = True
            env['CINEMA_CUTOVER'] = json.dumps(payload)
            subprocess.run(['node', str(HERE / 'stage-independent-config.js')], env=env, check=True)
            for name, content in originals.items():
                self.assertEqual((base / name).read_text(), content)
                self.assertEqual(stat.S_IMODE((base / name).stat().st_mode), modes[name])


if __name__ == '__main__':
    unittest.main()
