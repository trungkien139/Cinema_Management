// Executed by a short-lived Docker helper against the host's multihost directory.
const fs = require('fs'), p = require('path');
const base = process.env.CINEMA_CONFIG_DIRECTORY || '/config';
const data = JSON.parse(process.env.CINEMA_CUTOVER);
const backup = p.join(base, 'secrets', 'database-split-' + data.id);
if (data.restore) {
  if (fs.existsSync(p.join(backup, 'ready-to-restore'))) {
    const modes = JSON.parse(fs.readFileSync(p.join(backup, 'file-modes.json'), 'utf8'));
    for (const name of ['.env', ...Object.keys(data.files)]) {
      fs.copyFileSync(p.join(backup, name), p.join(base, name));
      fs.chmodSync(p.join(base, name), modes[name]);
    }
  }
} else {
  fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
  const modes = {};
  for (const name of ['.env', ...Object.keys(data.files)]) {
    modes[name] = fs.statSync(p.join(base, name)).mode & 0o777;
    fs.copyFileSync(p.join(base, name), p.join(backup, name), fs.constants.COPYFILE_EXCL);
    fs.chmodSync(p.join(backup, name), 0o600);
  }
  fs.writeFileSync(p.join(backup, 'file-modes.json'), JSON.stringify(modes), { mode: 0o600 });
  fs.writeFileSync(p.join(backup, 'ready-to-restore'), '1');
  let text = fs.readFileSync(p.join(base, '.env'), 'utf8');
  const values = { ...(data.envPatch || {}) };
  if (!data.onlyEnv) {
    values.INDEPENDENT_DATABASES = 'true';
    for (const domain of ['catalog', 'seat', 'booking', 'payment', 'notification'])
      values[domain.toUpperCase() + '_DATABASE_NAME'] = 'cinema_' + domain;
  }
  for (const [key, value] of Object.entries(values)) {
    const regex = new RegExp('^' + key + '=.*$', 'gm');
    text = regex.test(text) ? text.replace(regex, key + '=' + value) : text + '\n' + key + '=' + value + '\n';
  }
  for (const [name, content] of Object.entries(data.files)) {
    fs.writeFileSync(p.join(base, name), content);
    fs.chmodSync(p.join(base, name), modes[name]);
  }
  fs.writeFileSync(p.join(base, '.env'), text, { mode: 0o600 });
}
