'use strict';

// CI-only probe. No managed Redis URL, automatic retry or command forwarding.
const Redis = require('ioredis');
const { TLSSocket, checkServerIdentity } = require('node:tls');

function unavailable() {
  return new Error('Disposable INF Redis probe unavailable');
}

function fixtureTarget(settings) {
  const env = process.env;
  if (env.CI !== 'true' || env.GITHUB_ACTIONS !== 'true' || env.NODE_ENV !== 'test' ||
      env.NEXUS_DISPOSABLE_REDIS_TLS_REHEARSAL !== '1' || env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw unavailable();
  const port = Number(env.NEXUS_INF_REDIS_PROBE_PORT);
  const password = env.NEXUS_INF_REDIS_FIXTURE_PASSWORD;
  if (!Number.isInteger(port) || port < 1024 || port > 65535 ||
      typeof password !== 'string' || !/^[a-f0-9]{64}$/.test(password) ||
      !['127.0.0.1', 'localhost'].includes(settings?.host) || settings.port !== port ||
      settings.username !== 'default' || settings.password !== password ||
      typeof settings.ca !== 'string' ||
      ![env.NEXUS_INF_REDIS_TRUSTED_CA, env.NEXUS_INF_REDIS_OTHER_CA].includes(settings.ca) ||
      !/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(settings.ca.trim())) throw unavailable();
  return { host: settings.host, port, password, ca: settings.ca };
}

function withDeadline(operation, timeout) {
  let timer;
  return Promise.race([
    operation,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(unavailable(), { code: 'NEXUS_PROBE_TIMEOUT' })), timeout);
    }),
  ]).finally(() => clearTimeout(timer));
}

function classify(error) {
  const code = error?.code;
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') return 'hostname';
  if (['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT'].includes(code)) return 'certificate';
  if (code === 'NEXUS_PROBE_TIMEOUT' || code === 'ETIMEDOUT') return 'timeout';
  return 'other';
}

function waitSocketClose(stream) {
  if (!stream || stream.closed) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stream.removeListener('close', done);
      reject(unavailable());
    }, 1500);
    function done() {
      clearTimeout(timer);
      stream.removeListener('close', done);
      resolve();
    }
    stream.once('close', done);
    if (stream.closed) done();
  });
}

function createDisposableInfRedisProbe(settings) {
  const target = fixtureTarget(settings);
  const client = new Redis({
    host: '127.0.0.1', port: target.port, username: 'default', password: target.password, db: 0,
    tls: {
      rejectUnauthorized: true, ca: target.ca,
      ...(target.host === 'localhost' ? { servername: 'localhost' } : {}),
      checkServerIdentity: (_hostname, certificate) => checkServerIdentity(target.host, certificate),
    },
    lazyConnect: true, enableOfflineQueue: false, enableReadyCheck: false,
    retryStrategy: () => null, reconnectOnError: () => false, maxRetriesPerRequest: 0,
    connectTimeout: 2500, commandTimeout: 2500, disconnectTimeout: 500,
    autoResubscribe: false, autoResendUnfulfilledCommands: false, disableClientInfo: true,
  });
  let state = 'new';
  let failure = null;
  let closing;
  const record = error => {
    const kind = classify(error);
    if (failure === null || failure === 'other') failure = kind;
  };
  client.on('error', record);

  function verifiedSocket() {
    try {
      const stream = client.connector.stream;
      return process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0' && client.status === 'ready' &&
        stream instanceof TLSSocket && stream.encrypted === true && stream.authorized === true &&
        !stream.destroyed && !checkServerIdentity(target.host, stream.getPeerCertificate());
    } catch { return false; }
  }

  function close() {
    if (closing) return closing;
    state = 'closing';
    closing = (async () => {
      const stream = client.connector.stream;
      const closed = waitSocketClose(stream);
      try {
        client.disconnect(false);
        if (stream && !stream.destroyed) stream.destroy();
      } finally { await closed; }
      state = 'closed';
    })();
    return closing;
  }

  return {
    async connect() {
      if (state !== 'new') throw unavailable();
      state = 'connecting';
      try {
        fixtureTarget(settings);
        await withDeadline(client.connect(), 3000);
        if (state !== 'connecting' || !verifiedSocket()) throw unavailable();
        state = 'ready';
      } catch (error) {
        record(error);
        await close();
        throw unavailable();
      }
    },
    verifiedTls() { return state === 'ready' && verifiedSocket(); },
    async ping() {
      if (state !== 'ready' || !verifiedSocket()) throw unavailable();
      try {
        const response = await withDeadline(client.ping(), 3000);
        if (response !== 'PONG' || !verifiedSocket()) throw unavailable();
        return response;
      } catch (error) {
        record(error);
        await close();
        throw unavailable();
      }
    },
    close,
    failureKind() { return failure; },
  };
}

module.exports = { createDisposableInfRedisProbe };
