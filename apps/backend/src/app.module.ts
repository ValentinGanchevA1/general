import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { resolveRateLimitTracker } from './common/rate-limit-tracker';
import { RuntimeDiagnosticsService } from './common/runtime-diagnostics.service';
import { DiscoveryHttpDiagnosticsService } from './common/discovery-http-diagnostics.service';
import { RuntimeHttpDiagnosticsInterceptor } from './common/runtime-http-diagnostics.interceptor';
import { RuntimeHttpDiagnosticsService } from './common/runtime-http-diagnostics.service';
import { BlocksModule } from './modules/blocks/blocks.module';
import { FriendsModule } from './modules/friends/friends.module';
import { RedisModule } from './config/redis.module';
import { SecurityDataSourcesModule } from './config/security-data-sources';
import { resolvePostgresConnection } from './config/postgres-ssl';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { DiscoveryModule } from './modules/discovery/discovery.module';
import { InteractionsModule } from './modules/interactions/interactions.module';
import { PresenceModule } from './modules/presence/presence.module';
import { ChatModule } from './modules/chat/chat.module';
import { MessagingModule } from './modules/messaging/messaging.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AlertsModule } from './modules/alerts/alerts.module';
import { GeofencesModule } from './modules/geofences/geofences.module';
import { FeedModule } from './modules/feed/feed.module';
import { TrendingModule } from './modules/trending/trending.module';
import { GamificationModule } from './modules/gamification/gamification.module';
import { ChallengesModule } from './modules/challenges/challenges.module';
import { AchievementsModule } from './modules/achievements/achievements.module';
import { GiftsModule } from './modules/gifts/gifts.module';
import { VerificationModule } from './modules/verification/verification.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { SocialModule } from './modules/social/social.module';
import { RealtimeModule } from './realtime/realtime.module';
import { IdVerificationModule } from './modules/id-verification/id-verification.module';
import { EventsModule } from './modules/events/events.module';
import { ListingsModule } from './modules/listings/listings.module';
import { HealthModule } from './modules/health/health.module';
import { StoriesModule } from './modules/stories/stories.module';
import { DatingModule } from './modules/dating/dating.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { RuntimeConfigModule } from './modules/runtime-config/runtime-config.module';
import { ContentReportsModule } from './modules/content-reports/content-reports.module';
import { WorldsModule } from './modules/worlds/worlds.module';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => {
        const url = process.env.DATABASE_URL;
        if (url) {
          return {
            type: 'postgres' as const,
            ...resolvePostgresConnection(url, process.env),
            synchronize: false,
            entities: [],
          };
        }
        if (process.env.NODE_ENV === 'production') {
          throw new Error('DATABASE_URL must be set in production');
        }
        return {
          type: 'postgres' as const,
          host: process.env.DB_HOST ?? 'localhost',
          port: Number(process.env.DB_PORT ?? 5432),
          username: process.env.DB_USER ?? 'g88',
          password: process.env.DB_PASSWORD ?? 'g88dev',
          database: process.env.DB_NAME ?? 'g88',
          synchronize: false,
          entities: [],
        };
      },
    }),
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 120 }],
      getTracker: resolveRateLimitTracker,
    }),
    RedisModule,
    SecurityDataSourcesModule,
    AuthModule,
    UsersModule,
    DiscoveryModule,
    InteractionsModule,
    PresenceModule,
    ChatModule,
    MessagingModule,
    NotificationsModule,
    AlertsModule,
    GeofencesModule,
    FeedModule,
    TrendingModule,
    GamificationModule,
    ChallengesModule,
    AchievementsModule,
    GiftsModule,
    VerificationModule,
    SubscriptionsModule,
    SocialModule,
    RealtimeModule,
    IdVerificationModule,
    EventsModule,
    ListingsModule,
    HealthModule,
    RuntimeConfigModule,
    BlocksModule,
    FriendsModule,
    StoriesModule,
    DatingModule,
    AnalyticsModule,
    ContentReportsModule,
    WorldsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_INTERCEPTOR, useClass: RuntimeHttpDiagnosticsInterceptor },
    RuntimeHttpDiagnosticsService,
    RuntimeDiagnosticsService,
    DiscoveryHttpDiagnosticsService,
  ],
})
export class AppModule {}
