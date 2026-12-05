'use strict';

// Own the disposable runner lifecycle in one process. Secrets are generated
// after dependency installation, never placed in command arguments or exported
// to the parent workflow, and only passed to the subprocess that needs them.
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');

const SYSTEM_PATH = '/usr/bin:/bin';

// Ubuntu hosted runner's system Docker executable and local daemon only.
// Do not inherit PATH, DOCKER_HOST, DOCKER_CONTEXT or unrelated credentials.
function docker(args, { timeout = 120000, databaseCredential } = {}, spawn = spawnSync) {
  const env = { PATH: SYSTEM_PATH };
  if (databaseCredential !== undefined) env.POSTGRES_PASSWORD = databaseCredential;
  return spawn('/usr/bin/docker', ['--host=unix:///var/run/docker.sock', ...args], {
    encoding: 'utf8', timeout, env,
  });
}

function requireSuccess(result, description) {
  if (result.error || result.status !== 0) {
    throw new Error(description + ' failed.');
  }
}

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true' ||
      process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
      process.env.NEXUS_LOCAL_SEED_CI_DISPOSABLE !== 'true') {
    throw new Error('Disposable GitHub-hosted CI runner required.');
  }

  const databaseCredential = randomBytes(32).toString('hex');
  const fixtureCredential = randomBytes(32).toString('hex');
  const databaseUrl = 'postgresql://g88_qa_seed:' + databaseCredential + '@127.0.0.1:5433/g88_qa_seed';
  const containerName = 'nexus-qa-seed-' + randomBytes(16).toString('hex');
  for (const secret of [databaseCredential, fixtureCredential, databaseUrl]) {
    process.stdout.write('::add-mask::' + secret + '\n');
  }

  // Only the Docker startup subprocess receives the database credential.
  const cleanUp = () => {
    docker(['rm', '-f', containerName], { timeout: 15000 });
  };
  const onSignal = (code) => {
    cleanUp();
    process.exit(code);
  };
  const onInterrupt = () => onSignal(130);
  const onTerminate = () => onSignal(143);
  process.once('SIGINT', onInterrupt);
  process.once('SIGTERM', onTerminate);

  try {
    requireSuccess(docker([
      'run', '--detach', '--rm', '--name', containerName,
      '--publish', '127.0.0.1:5433:5432',
      '--env', 'POSTGRES_USER=g88_qa_seed',
      '--env', 'POSTGRES_DB=g88_qa_seed',
      '--env', 'POSTGRES_PASSWORD',
      'postgis/postgis:16-3.4',
    ], { databaseCredential }), 'Disposable PostGIS startup');

    // TCP readiness excludes PostgreSQL's temporary socket-only init server.
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const probe = docker([
        'exec', containerName, 'pg_isready', '-h', '127.0.0.1',
        '-p', '5432', '-U', 'g88_qa_seed', '-d', 'g88_qa_seed',
      ], { timeout: 5000 });
      if (probe.status === 0) {
        ready = true;
        break;
      }
      await delay(2000);
    }
    if (!ready) throw new Error('Disposable PostGIS did not become ready.');

    const testEnv = {
      PATH: SYSTEM_PATH,
      GITHUB_ACTIONS: process.env.GITHUB_ACTIONS,
      RUNNER_ENVIRONMENT: process.env.RUNNER_ENVIRONMENT,
      NEXUS_LOCAL_SEED_CI_DISPOSABLE: process.env.NEXUS_LOCAL_SEED_CI_DISPOSABLE,
      NEXUS_LOCAL_SEED_DATABASE_URL: databaseUrl,
      NEXUS_LOCAL_SEED_PASSWORD: fixtureCredential,
    };
    requireSuccess(spawnSync(process.execPath, [
      '--test', path.join(__dirname, 'seed.pg.test.cjs'),
    ], {
      env: testEnv,
      stdio: 'inherit',
      timeout: 240000,
    }), 'Disposable PostGIS seeder integration');
  } finally {
    cleanUp();
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onTerminate);
  }
}

module.exports = { docker };

if (require.main === module) {
  main().catch((error) => {
    // Child output from Docker is intentionally not printed.
    console.error(error instanceof Error ? error.message : 'Disposable runner failed.');
    process.exitCode = 1;
  });
}
