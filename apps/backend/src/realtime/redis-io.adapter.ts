import { Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import { createRedisClient, type RedisEnvironment } from '../config/redis-client';
import {
  assertSocketIoRedisConfiguration,
  socketIoRedisChannelKey,
} from './socket-io-redis.config';

export class RedisIoAdapter extends IoAdapter {
  private readonly redisLogger = new Logger(RedisIoAdapter.name);
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private publisher: Redis | null = null;
  private subscriber: Redis | null = null;
  private closing = false;

  async connectToRedis(env: RedisEnvironment = process.env): Promise<void> {
    assertSocketIoRedisConfiguration(env);

    const publisher = createRedisClient(
      {
        lazyConnect: true,
        maxRetriesPerRequest: null,
        connectionName: 'nexa-socketio-publisher',
      },
      env,
    );
    const subscriber = publisher.duplicate({
      lazyConnect: true,
      maxRetriesPerRequest: null,
      connectionName: 'nexa-socketio-subscriber',
    });

    this.attachErrorLogging(publisher, 'publisher');
    this.attachErrorLogging(subscriber, 'subscriber');

    try {
      await Promise.all([publisher.connect(), subscriber.connect()]);
      const channelKey = socketIoRedisChannelKey(env);
      this.closing = false;
      this.adapterConstructor = createAdapter(publisher, this.socketIoSubscriber(subscriber), {
        key: channelKey,
        publishOnSpecificResponseChannel: true,
      });
      this.publisher = publisher;
      this.subscriber = subscriber;
      this.redisLogger.log(`Socket.IO Redis Pub/Sub connected (channel prefix: ${channelKey})`);
    } catch (error: unknown) {
      publisher.disconnect();
      subscriber.disconnect();
      throw error;
    }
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
    return server;
  }

  override async close(server: Parameters<IoAdapter['close']>[0]): Promise<void> {
    this.closing = true;
    try {
      await super.close(server);
    } finally {
      // These clients only serve this adapter. Closing their connections
      // releases subscriptions without waiting for a Redis command or reconnect.
      this.publisher?.disconnect();
      this.subscriber?.disconnect();
      this.publisher = null;
      this.subscriber = null;
      this.adapterConstructor = null;
    }
  }

  private socketIoSubscriber(subscriber: Redis) {
    // The Redis adapter calls these commands without awaiting them. During
    // app shutdown it still detaches listeners, and disconnect releases every subscription.
    return {
      on: subscriber.on.bind(subscriber),
      off: subscriber.off.bind(subscriber),
      subscribe: subscriber.subscribe.bind(subscriber),
      psubscribe: subscriber.psubscribe.bind(subscriber),
      unsubscribe: (channels: string[]) => {
        if (!this.closing) {
          void subscriber.unsubscribe(...channels).catch(() => this.redisLogger.warn('Socket.IO Redis unsubscribe failed'));
        }
      },
      punsubscribe: (pattern: string) => {
        if (!this.closing) {
          void subscriber.punsubscribe(pattern).catch(() => this.redisLogger.warn('Socket.IO Redis pattern unsubscribe failed'));
        }
      },
    };
  }

  private attachErrorLogging(client: Redis, role: 'publisher' | 'subscriber'): void {
    client.on('error', (error: Error) => {
      this.redisLogger.error(`Socket.IO Redis ${role} error: ${error.message}`);
    });
  }
}
