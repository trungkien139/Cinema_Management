import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('starter',Path(__file__).with_name('start-all.py'))
starter=importlib.util.module_from_spec(spec);spec.loader.exec_module(starter)
class StartupTests(unittest.TestCase):
    def config(self):return {'NODE':'a','NODE_IP':'100.90.1.98','IP_A':'100.90.1.98','IP_B':'100.89.119.61','IP_C':'100.93.150.22'}
    def state(self):
        data={node+'/'+name:{'http':200} for node in 'abc' for name in ['etcd','web']}
        data.update({node+'/primary':{'http':200 if node=='b' else 503} for node in 'abc'})
        data.update({'a/'+name:{'http':200} for name in starter.PORTS})
        return data
    def test_web_200_cannot_mask_no_database_quorum(self):
        d=self.state()
        for node in 'abc':d[node+'/etcd']={'http':503};d[node+'/primary']={'http':503}
        self.assertFalse(starter.ready(self.config(),d))
    def test_two_members_one_primary_allow_surviving_host(self):
        d=self.state();d['c/etcd']={'http':None};d['c/primary']={'http':None}
        self.assertTrue(starter.ready(self.config(),d))
        d['a/primary']={'http':200};self.assertFalse(starter.ready(self.config(),d))
        d['a/primary']={'http':503};d['a/notification']={'http':503};self.assertFalse(starter.ready(self.config(),d))
    def test_start_only_stopped_containers_in_selected_project(self):
        rows={'pg':{'State':'exited','ID':'pg-id'},'booking':{'State':'running','ID':'booking-id'}}
        with patch.object(starter,'inventory',return_value=rows),patch.object(starter,'run') as run:
            starter.start_existing('cinema-lan-a',['pg','booking'])
        run.assert_called_once_with(['docker','start','pg-id'],timeout=45)
    def test_missing_stateful_container_never_bootstraps_new_cluster(self):
        calls=[]
        def run(args,**kw):calls.append(args);return SimpleNamespace(returncode=0,stdout='100.90.1.98')
        with patch.object(starter,'ensure_docker'),patch.object(starter,'run',side_effect=run),patch.object(starter,'inventory',return_value={}):
            with self.assertRaisesRegex(RuntimeError,'Thiếu container dữ liệu'):starter.start(self.config())
        self.assertFalse(any('up' in c or 'bootstrap' in c or 'start' in c for c in calls))
if __name__=='__main__':unittest.main()
