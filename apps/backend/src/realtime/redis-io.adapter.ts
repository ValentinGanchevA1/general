import { Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import type { Server } from 'socket.io';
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
  private readonly servers = new Set<Server>();

  private isolate(): void {
    if (this.isolated) return;
    this.isolated = true;
    for (const server of this.servers) {
      for (const socket of server.engine.clients ? Object.values(server.engine.clients) : []) socket.close(true);
    }
    this.redisLogger.error('Redis transport lost; realtime isolated until process restart');
  }

  async connectToRedis(env: RedisEnvironment = process.env): Promise<void> {
    assertSocketIoRedisConfiguration(env);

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
      const channelKey = socketIoRedisChannelKey(env);
      this.adapterConstructor = createAdapter(publisher, subscriber, {
        key: channelKey,
        publishOnSpecificResponseChannel: true,
      });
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
    this.servers.add(server);
    server.engine.use((_request, _response, next) => {
      next(this.isRedisReady() ? undefined : new Error('Realtime unavailable'));
    });
    server.engine.on('connection', socket => {
      if (!this.isRedisReady()) socket.close(true);
    });
    return server;
  }

  override async close(server: Parameters<IoAdapter['close']>[0]): Promise<void> {
    try {
      this.isolated = true;
      this.servers.delete(server);
      await super.close(server);
    } finally {
      await this.closeRedisConnections();
    }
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
