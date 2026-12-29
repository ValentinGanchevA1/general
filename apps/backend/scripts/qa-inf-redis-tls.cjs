'use strict';

// Independent loopback-only Redis TLS service. The existing CI Redis service
// is inspected for its already-local immutable image ID; never reconfigured.
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { mkdirSync, readFileSync, writeFileSync, rmSync, lstatSync, realpathSync } = require('node:fs');
const { join, isAbsolute } = require('node:path');

const systemEnv = { PATH: '/usr/bin:/bin', LANG: 'C', HOME: process.env.HOME };
function docker(...args) {
  return execFileSync('/usr/bin/docker', ['--host', 'unix:///var/run/docker.sock', ...args], {
    env: systemEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000,
  }).trim();
}
function inspect(id) {
  const values = JSON.parse(docker('inspect', id));
  assert.equal(values.length, 1);
  return values[0];
}

function run() {
  assert.equal(process.env.CI, 'true');
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_REDIS_TLS_REHEARSAL, '1');
  assert.equal(process.env.NODE_ENV, 'test');
  const serviceId = process.env.NEXUS_QA_REDIS_CONTAINER;
  assert.ok(typeof serviceId === 'string' && /^[a-f0-9]{64}$/.test(serviceId));
  const service = inspect(serviceId);
  assert.equal(service.Id, serviceId);
  assert.equal(service.Config.Image, 'redis:7-alpine');
  assert.equal(service.State.Running, true);
  assert.deepEqual(service.NetworkSettings.Ports['6379/tcp'], [{ HostIp: '127.0.0.1', HostPort: '6379' }]);
  assert.ok(typeof service.Image === 'string' && /^sha256:[a-f0-9]{64}$/.test(service.Image));

  const workspace = process.env.RUNNER_TEMP;
  if (!workspace || !isAbsolute(workspace) || /[,\r\n]/.test(workspace) || realpathSync(workspace) !== workspace) {
    throw new Error('Invalid runner workspace');
  }
  const stat = lstatSync(workspace);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o022) !== 0) {
    throw new Error('Unsafe runner workspace');
  }
  const token = randomUUID();
  const root = join(workspace, 'nexus-rem02-redis-tls-' + token);
  mkdirSync(root, { mode: 0o700, recursive: false });
  let containerId;
  const name = 'nexus-rem02-redis-' + token;
  const openssl = (...args) => execFileSync('/usr/bin/openssl', args, {
    cwd: root, env: systemEnv, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
  });
  const put = (path, data) => writeFileSync(path, data, { mode: 0o600, flag: 'wx' });
  try {
    const allocated = lstatSync(root);
    assert.ok(allocated.isDirectory() && allocated.uid === process.getuid() && (allocated.mode & 0o077) === 0);
    for (const ca of ['ca', 'other']) {
      openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=Nexus ephemeral Redis ' + ca,
        '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
        '-keyout', ca + '.key', '-out', ca + '.crt');
    }
    openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=127.0.0.1',
      '-keyout', 'server.key', '-out', 'server.csr');
    put(join(root, 'leaf.ext'), 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1\n');
    openssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key',
      '-CAcreateserial', '-days', '1', '-extfile', 'leaf.ext', '-out', 'server.crt');
    openssl('verify', '-CAfile', 'ca.crt', '-verify_ip', '127.0.0.1', 'server.crt');

    // Mount only the leaf key and public certificates, not either CA key.
    const mount = join(root, 'redis');
    mkdirSync(mount, { mode: 0o700, recursive: false });
    for (const file of ['server.key', 'server.crt', 'ca.crt']) {
      put(join(mount, file), readFileSync(join(root, file)));
    }
    const password = randomBytes(32).toString('hex');
    put(join(mount, 'redis.conf'), [
      'bind 0.0.0.0', 'protected-mode yes', 'port 0', 'tls-port 6379',
      'tls-cert-file /fixture/server.crt', 'tls-key-file /fixture/server.key',
      'tls-ca-cert-file /fixture/ca.crt', 'tls-auth-clients no',
      'requirepass ' + password, 'save ""', 'appendonly no',
      'dir /tmp', 'daemonize no', 'loglevel warning', '',
    ].join('\n'));

    containerId = docker('create', '--pull=never', '--name', name,
      '--label', 'nexus.rem02.redis-tls=' + token,
      '--network', 'bridge', '--publish', '127.0.0.1::6379',
      '--user', process.getuid() + ':' + process.getgid(), '--read-only',
      '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=16m',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--pids-limit', '64', '--memory', '128m',
      '--mount', 'type=bind,source=' + mount + ',target=/fixture,readonly',
      '--entrypoint', '/usr/local/bin/redis-server', service.Image, '/fixture/redis.conf');
    assert.match(containerId, /^[a-f0-9]{64}$/);
    docker('start', containerId);
    const active = inspect(containerId);
    assert.equal(active.Id, containerId);
    assert.equal(active.Image, service.Image);
    assert.equal(active.Config.Labels['nexus.rem02.redis-tls'], token);
    assert.equal(active.State.Running, true);
    const bindings = active.NetworkSettings.Ports['6379/tcp'];
    assert.equal(bindings.length, 1);
    assert.equal(bindings[0].HostIp, '127.0.0.1');
    const port = Number(bindings[0].HostPort);
    assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535 && port !== 6379);
    const child = spawnSync(process.execPath, ['--test', join(__dirname, 'inf-redis-disposable-probe.test.cjs')], {
      env: {
        ...systemEnv, CI: 'true', GITHUB_ACTIONS: 'true', NODE_ENV: 'test',
        NEXUS_DISPOSABLE_REDIS_TLS_REHEARSAL: '1',
        NEXUS_INF_REDIS_SERVER_PORT: String(port), NEXUS_INF_REDIS_PROBE_PORT: String(port),
        NEXUS_INF_REDIS_FIXTURE_PASSWORD: password,
        NEXUS_INF_REDIS_TRUSTED_CA: readFileSync(join(root, 'ca.crt'), 'utf8'),
        NEXUS_INF_REDIS_OTHER_CA: readFileSync(join(root, 'other.crt'), 'utf8'),
      },
      stdio: 'inherit', timeout: 90000,
    });
    if (child.error || child.status !== 0 || child.signal) throw new Error('Disposable Redis TLS tests failed');
  } finally {
    try {
      if (containerId && /^[a-f0-9]{64}$/.test(containerId)) {
        const created = inspect(containerId);
        assert.equal(created.Config.Labels['nexus.rem02.redis-tls'], token);
        docker('rm', '-f', containerId);
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
  process.stdout.write(JSON.stringify({
    gate: 'REM-02B.3-C2', standaloneRedisTlsProbeRehearsalPassed: true,
    originalRedisServiceUnchanged: true, disposition: 'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',
  }) + '\n');
}

try { run(); }
catch {
  process.stderr.write('Disposable Redis TLS rehearsal failed (details withheld)\n');
  process.exitCode = 1;
}
