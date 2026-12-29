'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { WebSocketGateway } = require('@nestjs/websockets');
const Redis = require('ioredis');
const ts = require('typescript');

assert.equal(process.env.NEXUS_DISPOSABLE_SOCKET_REHEARSAL, '1');
assert.ok(process.send, 'Run the disposable signal fixture as a child process with IPC');

// Load the production adapter and fixture client outside Jest's process sandbox.
const previousLoader = require.extensions['.ts'];
require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  module._compile(outputText, filename);
};
let RedisIoAdapter;
let SocketIoWireClient;
try {
  ({ RedisIoAdapter } = require('../src/realtime/redis-io.adapter.ts'));
  ({ SocketIoWireClient } = require('../src/realtime/socket-io-wire-test-client.ts'));
} finally {
  if (previousLoader) require.extensions['.ts'] = previousLoader;
  else delete require.extensions['.ts'];
}

function report(message) {
  return new Promise((resolve, reject) => {
    process.send(message, error => {
      if (error) reject(error);
      else resolve();
    });
  });
}

async function main() {
  let httpServer;
  let connectedSocket;
  class FixtureGateway {
    handleConnection(client) { connectedSocket = client; }
  }
  WebSocketGateway({ namespace: '/realtime' })(FixtureGateway);
  class ShutdownWitness {
    async onApplicationShutdown(signal) {
      assert.equal(signal, 'SIGTERM');
      assert.equal(httpServer.listening, false);
      assert.equal(connectedSocket.connected, false);
      await report('shutdown complete');
    }
  }
  const FixtureModule = class {
    // Nest requires a distinct module metatype for the shutdown fixture.
    static fixture = 'socket-sigterm';
  };
  Module({ providers: [FixtureGateway, ShutdownWitness] })(FixtureModule);

  const app = await NestFactory.create(FixtureModule, { logger: false });
  const adapter = new RedisIoAdapter(app);
  const clients = [];
  const duplicate = Redis.prototype.duplicate;
  Redis.prototype.duplicate = function (...args) {
    const subscriber = duplicate.apply(this, args);
    clients.push(this, subscriber);
    return subscriber;
  };
  try {
    await adapter.connectToRedis({
      REDIS_URL: 'redis://127.0.0.1:6379/15',
      SOCKET_IO_REDIS_ADAPTER: 'enabled',
      SOCKET_IO_REDIS_CHANNEL_PREFIX: 'nexus-qa-sigterm-' + randomUUID(),
    });
  } finally {
    Redis.prototype.duplicate = duplicate;
  }

  app.useWebSocketAdapter(adapter);
  app.enableShutdownHooks();
  await app.listen(0, '127.0.0.1');
  httpServer = app.getHttpServer();
  const address = httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const socket = new SocketIoWireClient(`ws://127.0.0.1:${address.port}/socket.io/?EIO=4&transport=websocket`);
  await socket.connect('disposable-fixture');
  assert.equal(connectedSocket?.connected, true);
  assert.equal(clients.length, 2);

  const disconnected = Promise.all(clients.map(client => once(client, 'end')));
  for (const client of clients) client.disconnect();
  await disconnected;
  await report('ready for SIGTERM');
}

void main().catch(error => {
  console.error(error);
  process.exit(1);
});
