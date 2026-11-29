"""Execute the POSIX supervisor with controlled health/CLI/daemon peers.
No tailnet credentials or production outages; live TailVIP tests remain pending.
"""
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time
import unittest


class EntryWatchTest(unittest.TestCase):
    def test_withdraws_failed_edge_closes_daemon_and_recovers_without_restart_loop(self):
        source=Path(__file__).with_name('entry')/'entrypoint.sh'
        processes=[]
        with tempfile.TemporaryDirectory() as directory:
            base=Path(directory);control=base/'control';calls=base/'calls';control.write_text('up')
            scripts={
                'containerboot':"#!/bin/sh\ntrap 'exit 0' TERM INT\nwhile :; do sleep 0.2; done\n",
                'tailscale':"#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$ENTRY_TEST_CALLS\"\nexit 0\n",
                'wget':"#!/bin/sh\n[ \"$(cat \"$ENTRY_TEST_CONTROL\")\" = up ]\n",
            }
            for name,text in scripts.items():
                (base/name).write_text(text);(base/name).chmod(0o755)
            env={**os.environ,'PATH':str(base)+':'+os.environ['PATH'],
                 'ENTRY_TEST_CALLS':str(calls),'ENTRY_TEST_CONTROL':str(control),
                 'ENTRY_PROBE_INTERVAL_SECONDS':'0.2'}
            def start():
                process=subprocess.Popen(['sh',str(source),str(base/'containerboot')],env=env,
                    start_new_session=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                processes.append(process);return process
            def wait_call(command,count=1):
                deadline=time.monotonic()+8
                while time.monotonic()<deadline:
                    lines=calls.read_text().splitlines() if calls.exists() else []
                    if lines.count(command)>=count:return lines
                    time.sleep(0.05)
                self.fail('Missing lifecycle command: '+command)
            try:
                process=start();wait_call('serve advertise svc:cinemax')
                time.sleep(0.6)
                self.assertEqual(calls.read_text().splitlines().count('serve advertise svc:cinemax'),1)
                control.write_text('down');wait_call('serve drain svc:cinemax')
                process.wait(timeout=8)
                process=start();wait_call('serve drain svc:cinemax',2)
                time.sleep(0.6)
                self.assertIsNone(process.poll())
                self.assertEqual(calls.read_text().splitlines().count('serve advertise svc:cinemax'),1)
                control.write_text('up');wait_call('serve advertise svc:cinemax',2)
                process.terminate();process.wait(timeout=8)
                self.assertGreaterEqual(calls.read_text().splitlines().count('serve drain svc:cinemax'),3)
            finally:
                for process in processes:
                    try:os.killpg(process.pid,signal.SIGTERM)
                    except ProcessLookupError:pass
                    try:process.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid,signal.SIGKILL);process.wait(timeout=3)


if __name__=='__main__':unittest.main()
