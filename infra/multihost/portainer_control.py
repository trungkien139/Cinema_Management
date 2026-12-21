"""Authenticated Portainer Docker API client. Credentials come only from process env."""
import json
import os
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
import unicodedata
import uuid


class PortainerAuthenticationError(RuntimeError):
    """Authentication rejected before any Docker operations are performed."""


class Portainer:
    def __init__(self):
        self.base = os.environ.get('PORTAINER_URL', 'https://localhost:9443/api').rstrip('/')
        # Only the local self-signed Portainer UI is exempted from CA validation.
        hostname = urllib.parse.urlsplit(self.base).hostname
        self.context = ssl._create_unverified_context() if hostname in ('localhost', '127.0.0.1') else ssl.create_default_context()
        self.token = None
        self.username = os.environ.get('PORTAINER_USER', 'admin')
        self.token = self.request('POST', '/auth', {
            'Username': self.username,
            'Password': os.environ['PORTAINER_PASSWORD'],
        })['jwt']

    def request(self, method, path, body=None, raw=False, timeout=90, content_type='application/json'):
        headers = {'Content-Type': content_type}
        if self.token:
            headers['Authorization'] = 'Bearer ' + self.token
        data = body if isinstance(body, bytes) else json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, context=self.context, timeout=timeout) as response:
                data = response.read()
                return data if raw else json.loads(data) if data else None
        except urllib.error.HTTPError as error:
            if method == 'POST' and path == '/auth' and error.code in (401, 422):
                error.close()
                password = os.environ.get('PORTAINER_PASSWORD', '')
                hints = ['Check the username, API address and password source. '
                         'deploy-entry.py --prompt-password ignores an existing PORTAINER_PASSWORD.']
                if password != password.strip():
                    hints.append('The supplied password has leading/trailing whitespace.')
                if any(unicodedata.category(char) == 'Cf' for char in password):
                    hints.append('The supplied password contains invisible Unicode formatting characters; type it manually.')
                raise PortainerAuthenticationError(
                    f'Portainer rejected login for user {getattr(self, "username", "admin")!r} '
                    f'at {self.base} (HTTP {error.code}). ' + ' '.join(hints)) from None
            # Docker reports already-stopped/already-started containers as HTTP 304.
            if error.code == 304 and method == 'POST' and ('/stop' in path or path.endswith('/start')):
                return None
            # Do not print request headers, container env or authentication payloads.
            message = error.read().decode(errors='replace')[:700]
            raise RuntimeError(f'Portainer {method} {path}: HTTP {error.code}: {message}') from None

    def environment(self, name, address):
        for env in self.request('GET', '/endpoints'):
            if env.get('URL', '').removeprefix('tcp://').removeprefix('https://') == address:
                return env['Id']
        boundary = 'cinema-' + uuid.uuid4().hex
        fields = {'Name': name, 'EndpointCreationType': '2', 'URL': 'tcp://' + address,
                  'TLS': 'true', 'TLSSkipVerify': 'true', 'TLSSkipClientVerify': 'true'}
        body = ''.join(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'
                       for k, v in fields.items()) + f'--{boundary}--\r\n'
        return self.request('POST', '/endpoints', body.encode(), content_type='multipart/form-data; boundary=' + boundary)['Id']

    def docker(self, endpoint, method, path, body=None, **kwargs):
        return self.request(method, f'/endpoints/{endpoint}/docker' + path, body, **kwargs)

    def containers(self, endpoint, project):
        filters = urllib.parse.quote(json.dumps({'label': ['com.docker.compose.project=' + project]}))
        return self.docker(endpoint, 'GET', '/containers/json?all=true&filters=' + filters)

    def inspect(self, endpoint, container):
        return self.docker(endpoint, 'GET', '/containers/' + container + '/json')

    def exec(self, endpoint, container, cmd):
        execution = self.docker(endpoint, 'POST', '/containers/' + container + '/exec', {
            'AttachStdout': True, 'AttachStderr': True, 'Cmd': cmd,
        })['Id']
        output = self.docker(endpoint, 'POST', '/exec/' + execution + '/start', {'Detach': False, 'Tty': False}, raw=True)
        stdout, stderr = bytearray(), bytearray()
        while len(output) >= 8:
            length = int.from_bytes(output[4:8], 'big')
            if len(output) < 8 + length:
                raise RuntimeError('Truncated Docker exec stream')
            (stderr if output[0] == 2 else stdout).extend(output[8:8 + length])
            output = output[8 + length:]
        result = self.docker(endpoint, 'GET', '/exec/' + execution + '/json')
        if result.get('ExitCode') != 0:
            raise RuntimeError('Remote command failed: ' + stderr.decode(errors='replace')[:700])
        return stdout.decode()

    def one_off(self, endpoint, image, mounts, cmd, env=None, user='0'):
        name = 'cinema-migration-helper-' + uuid.uuid4().hex[:12]
        container = self.docker(endpoint, 'POST', '/containers/create?name=' + name, {
            'Image': image, 'User': user, 'Cmd': cmd, 'Env': env or [],
            'HostConfig': {'Binds': mounts, 'NetworkMode': 'none'},
        })['Id']
        succeeded = False
        try:
            self.docker(endpoint, 'POST', '/containers/' + container + '/start')
            result = self.docker(endpoint, 'POST', '/containers/' + container + '/wait?condition=not-running', timeout=120)
            if result['StatusCode'] != 0:
                raise RuntimeError('Configuration helper failed; inspect its logs on the host. Container: ' + name)
            succeeded = True
        finally:
            if succeeded:
                self.docker(endpoint, 'DELETE', '/containers/' + container + '?force=true')


if __name__ == '__main__':
    client = Portainer()
    for env in client.request('GET', '/endpoints'):
        print(json.dumps({key: env.get(key) for key in ('Id', 'Name', 'URL', 'Status')}))
