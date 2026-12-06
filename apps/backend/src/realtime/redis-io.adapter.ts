import { Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import type { IncomingMessage, ServerResponse } from 'node:http';

// Structural boundary avoids coupling to Nest's separately resolved Socket.IO version.
interface LocalTransport {
  close(discard?: boolean): void;
  once(event: 'close', listener: () => void): void;
}
interface LocalEngine {
  use(middleware: (request: IncomingMessage, response: ServerResponse, next: (error?: Error) => void) => void): void;
  on(event: 'connection', listener: (socket: LocalTransport) => void): void;
}
import { attachRedisErrorLogging, connectRedisForStartup, createRedisClient, type RedisEnvironment } from '../config/redis-client';
import {
  assertSocketIoRedisConfiguration,
  socketIoRedisChannelKey,
} from './socket-io-redis.config';

export class RedisIoAdapter extends IoAdapter {
  private readonly redisLogger = new Logger(RedisIoAdapter.name);
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private publisher: Redis | null = null;
  private subscriber: Redis | null = null;
  private isolated = false;
  private closing = false;
  private starting = false;
  private readonly transports = new Set<LocalTransport>();

  private isolate(): void {
    if (this.isolated) return;
    this.isolated = true;
    for (const socket of this.transports) socket.close(true);
    this.transports.clear();
    this.redisLogger.error('Redis transport lost; realtime isolated until process restart');
  }

  async connectToRedis(env: RedisEnvironment = process.env): Promise<void> {
    if (this.starting || this.closing || this.isolated || this.publisher || this.subscriber) {
      throw new Error('RedisIoAdapter cannot be reused');
    }
    assertSocketIoRedisConfiguration(env);
    this.starting = true;
    try {
      await this.initializeRedis(env);
    } finally {
      this.starting = false;
    }
  }

  private async initializeRedis(env: RedisEnvironment): Promise<void> {
    const publisher = createRedisClient(
      {
        lazyConnect: true,
        enableOfflineQueue: false,
        autoResendUnfulfilledCommands: false,
        maxRetriesPerRequest: 1,
        connectionName: 'nexa-socketio-publisher',
      },
      env,
    );
    const subscriber = publisher.duplicate({
      lazyConnect: true,
      enableOfflineQueue: false,
      autoResendUnfulfilledCommands: false,
      maxRetriesPerRequest: 1,
      connectionName: 'nexa-socketio-subscriber',
    });

    attachRedisErrorLogging(subscriber);

    try {
      await connectRedisForStartup([publisher, subscriber]);
      if (this.closing || this.isolated) throw new Error('Realtime unavailable');
      const channelKey = socketIoRedisChannelKey(env);
      // The upstream adapter has fire-and-forget Redis commands. Observe their
      // rejections without changing the original promise returned to awaiting callers.
      for (const client of [publisher, subscriber]) {
        const send = client.sendCommand.bind(client);
        client.sendCommand = (...args: Parameters<Redis['sendCommand']>) => {
          const result = send(...args);
          void Promise.resolve(result).catch(() => this.isolate());
          return result;
        };
      }
      const factory = createAdapter(publisher, this.socketIoSubscriber(subscriber), {
        key: channelKey,
        publishOnSpecificResponseChannel: true,
      });
      // Socket.IO invokes its adapter factory with new, so an arrow is not valid.
      const isRedisReady = () => this.isRedisReady();
      this.adapterConstructor = function (...args: Parameters<typeof factory>) {
        const adapter = factory(...args);
        const broadcast = adapter.broadcast.bind(adapter);
        adapter.broadcast = (...packet: Parameters<typeof adapter.broadcast>) => {
          if (isRedisReady()) broadcast(...packet);
        };
        const broadcastWithAck = adapter.broadcastWithAck.bind(adapter);
        adapter.broadcastWithAck = (...args: Parameters<typeof adapter.broadcastWithAck>) => {
          if (isRedisReady()) broadcastWithAck(...args);
          else args[2](0);
        };
        return adapter;
      };
      this.publisher = publisher;
      this.subscriber = subscriber;
      for (const client of [publisher, subscriber]) {
        client.on('close', () => this.isolate());
        client.on('reconnecting', () => this.isolate());
        client.on('end', () => this.isolate());
        client.on('error', () => this.isolate());
      }
      this.redisLogger.log(`Socket.IO Redis Pub/Sub connected (channel prefix: ${channelKey})`);
    } catch (error: unknown) {
      publisher.disconnect();
      subscriber.disconnect();
      throw error;
    }
  }

  isRedisReady(): boolean {
    return !this.isolated && this.publisher?.status === 'ready' && this.subscriber?.status === 'ready';
  }

  override createIOServer(
    port: Parameters<IoAdapter['createIOServer']>[0],
    options?: Parameters<IoAdapter['createIOServer']>[1],
  ): ReturnType<IoAdapter['createIOServer']> {
    const adapterConstructor = this.adapterConstructor;
    if (!adapterConstructor) {
      throw new Error('RedisIoAdapter.connectToRedis() must succeed before creating Socket.IO');
    }

    const server = super.createIOServer(port, options);
    server.adapter(adapterConstructor);
    const engine: LocalEngine = server.engine;
    engine.use((_request, _response, next) => {
      next(this.isRedisReady() ? undefined : new Error('Realtime unavailable'));
    });
    engine.on('connection', socket => {
      if (!this.isRedisReady()) { socket.close(true); return; }
      this.transports.add(socket);
      socket.once('close', () => this.transports.delete(socket));
    });
    return server;
  }

  override async close(server: Parameters<IoAdapter['close']>[0]): Promise<void> {
    try {
      this.closing = true;
      this.isolated = true;
      this.transports.clear();
      await super.close(server);
    } finally {
      await this.closeRedisConnections();
    }
  }

  async disconnectRedis(): Promise<void> {
    this.isolate();
    await this.closeRedisConnections();
  }

  private socketIoSubscriber(subscriber: Redis) {
    return {
      on: subscriber.on.bind(subscriber),
      off: subscriber.off.bind(subscriber),
      subscribe: subscriber.subscribe.bind(subscriber),
      psubscribe: subscriber.psubscribe.bind(subscriber),
      unsubscribe: (channels: string[]) => {
        if (!this.closing) void subscriber.unsubscribe(...channels).catch(() => this.isolate());
      },
      punsubscribe: (pattern: string) => {
        if (!this.closing) void subscriber.punsubscribe(pattern).catch(() => this.isolate());
      },
    };
  }

  private async closeRedisConnections(): Promise<void> {
    const clients = [this.publisher, this.subscriber].filter(
      (client): client is Redis => client !== null,
    );

    this.publisher = null;
    this.subscriber = null;
    this.adapterConstructor = null;

    await Promise.allSettled(
      clients.map(async (client) => {
        if (client.status === 'end') return;
        if (client.status === 'wait') {
          client.disconnect();
          return;
        }

        client.disconnect();
      }),
    );
  }
}
