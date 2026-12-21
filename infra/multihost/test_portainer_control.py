"""Regression: coordinated cutover stops writers before recreating them."""
import io
import os
import ssl
import unittest
import urllib.error
from unittest.mock import patch
from portainer_control import Portainer, PortainerAuthenticationError


class DockerIdempotencyTests(unittest.TestCase):
    def setUp(self):
        self.client = object.__new__(Portainer)
        self.client.base = 'https://localhost:9443/api'
        self.client.context = ssl._create_unverified_context()
        self.client.token = 'test-token'

    def request_failing(self, method, path, status):
        failure = urllib.error.HTTPError('https://localhost/api' + path, status, 'Docker response', {}, io.BytesIO(b'failure'))
        with patch('urllib.request.urlopen', side_effect=failure):
            return self.client.request(method, path)

    def test_recreating_an_already_stopped_writer_is_allowed(self):
        self.assertIsNone(self.request_failing('POST', '/endpoints/3/docker/containers/writer/stop?t=40', 304))

    def test_starting_an_already_running_container_is_allowed(self):
        self.assertIsNone(self.request_failing('POST', '/endpoints/3/docker/containers/writer/start', 304))

    def test_idempotent_handling_does_not_hide_other_docker_failures(self):
        with self.assertRaises(RuntimeError):
            self.request_failing('POST', '/endpoints/3/docker/containers/writer/stop?t=40', 500)
        with self.assertRaises(RuntimeError):
            self.request_failing('GET', '/endpoints/3/docker/containers/writer/json', 304)

    def test_rejected_login_reports_target_without_exposing_password(self):
        secret='private-test-password'
        with patch.dict(os.environ,{'PORTAINER_PASSWORD':secret}):
            for code in [401,422]:
                with self.assertRaises(PortainerAuthenticationError) as caught:
                    self.request_failing('POST','/auth',code)
                self.assertIn('https://localhost:9443/api',str(caught.exception))
                self.assertIn('--prompt-password',str(caught.exception))
                self.assertNotIn(secret,str(caught.exception))

    def test_rejected_login_identifies_invisible_copy_paste_characters(self):
        with patch.dict(os.environ,{'PORTAINER_PASSWORD':'secret\u200b '}):
            with self.assertRaises(PortainerAuthenticationError) as caught:
                self.request_failing('POST','/auth',422)
        self.assertIn('invisible Unicode',str(caught.exception))
        self.assertIn('whitespace',str(caught.exception))


if __name__ == '__main__':
    unittest.main()
