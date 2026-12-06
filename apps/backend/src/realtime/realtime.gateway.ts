import { boundSocketSessionEpoch, currentSocketSessionIndexes, parseSocketSessionEpoch } from './socket-session-epoch';
import { datingFeatureEnabled } from '../modules/dating/dating-feature';
import { UgcTermsAcceptanceService, ugcTermsAcceptanceEnabled } from '../modules/auth/ugc-terms-acceptance.service';
import { PresencePrivacyNotifier } from '../modules/auth/presence-privacy-notifier';
import {
  ForbiddenException,
  GoneException,
  Inject,
  Logger,
  OnModuleDestroy,
  NotFoundException,
  Optional,
  UseGuards,
  UsePipes,
  ValidationPipe,
  forwardRef,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { isUUID } from 'class-validator';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SocketData,
  AckResult,
  WaveReceivedEvent,
  ChatMessageEvent,
  GiftReceivedEvent,
  AchievementUnlockedEvent,
  LevelUpEvent,
  ChallengeCompletedEvent,
  LeaderboardRankUpEvent,
  EventPollDelta,
  EventQuestionDelta,
  EventQuestionUpvoteDelta,
  StoryNewEvent,
  LocationShareSession,
  FriendRequestEvent,
  FriendAcceptedEvent,
} from '@g88/shared';

import { WsJwtGuard } from './ws-jwt.guard';
import { EventRoomAccessService } from './event-room-access.service';
import { DiscoveryPresencePublisher } from './discovery-presence.publisher';
import {
  ChatSendDto,
  ConversationJoinDto,
  ConversationLeaveDto,
  EventRoomDto,
  LocationShareStartDto,
  LocationShareStopDto,
  LocationShareUpdateDto,
  PresenceUpdateDto,
} from './realtime.dto';
import { PresenceService } from '../modules/presence/presence.service';
import { ChatService } from '../modules/chat/chat.service';
import { ChatRealtimeAccessService } from '../modules/chat/chat-realtime-access.service';
import { LocationShareService } from '../modules/chat/location-share.service';
import { NotificationsService } from '../modules/notifications/notifications.service';
import { ChallengesService } from '../modules/challenges/challenges.service';
import { FriendsService } from '../modules/friends/friends.service';
import type { JwtPayload } from '../modules/auth/jwt.strategy';
import { assertCurrentAccessTokenEpoch } from '../modules/auth/access-token-epoch';
import { SessionRevocationNotifier } from '../modules/auth/session-revocation-notifier';
import { shouldUseSocketIoRedisAdapter } from './socket-io-redis.config';
import { AdultEligibilityService, adultAgeGateEnabled } from '../modules/auth/adult-eligibility.service';
import { corsOrigins } from '../common/cors-origins';

interface LocationUpdateHint { conversationId: string; sessionId: string; updatedAt: string }
type LocationLifecycleHint =
  | { kind: 'started'; conversationId: string; sessionId: string; messageId: string }
  | { kind: 'ended'; conversationId: string; sessionId: string; endedAt: string };

export interface RealtimeInterServerEvents {
  'auth:session-changed': (subject: string) => void;
  'location:delivery-hint': (hint: LocationUpdateHint) => void;
  'location:lifecycle-hint': (hint: LocationLifecycleHint) => void;
}

type G88Server = Server<ClientToServerEvents, ServerToClientEvents, RealtimeInterServerEvents, SocketData>;
type G88Socket = Socket<ClientToServerEvents, ServerToClientEvents, RealtimeInterServerEvents, SocketData>;
type LocationDeliverySocket = Pick<Awaited<ReturnType<G88Server['fetchSockets']>>[number], 'id' | 'data' | 'disconnect'>;

/** Match the 0.02-degree public discovery grid for legacy cell presence deltas. */
export function approximatePublicLocation(lat: number, lng: number): { lat: number; lng: number } {
  const snap = (value: number): number => Math.round(value / 0.02) * 0.02;
  return { lat: snap(lat), lng: snap(lng) };
}

function extractApiError(err: unknown): { code: string; message: string } {
  if (
    err instanceof ForbiddenException ||
    err instanceof NotFoundException ||
    err instanceof GoneException
  ) {
    const response = err.getResponse();
    if (typeof response === 'object' && response !== null) {
      const r = response as { code?: string; message?: string | string[] };
      const message = Array.isArray(r.message)
        ? r.message.join(', ')
        : (r.message ?? err.message);
      return { code: r.code ?? 'forbidden', message };
    }
  }
  if (err instanceof Error) {
    return { code: 'unknown_error', message: err.message };
  }
  return { code: 'unknown_error', message: String(err) };
}

@WebSocketGateway({
  namespace: '/realtime',
  cors: {
    origin: corsOrigins(),
    credentials: true,
  },
})
@UseGuards(WsJwtGuard)
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, OnModuleDestroy {
  @WebSocketServer()
  server!: G88Server;

  private readonly logger = new Logger(RealtimeGateway.name);
  /** Bound on-node eviction; not an immediate cross-node revocation protocol. */
  private static readonly AGE_SWEEP_MS = 10_000;
  private ageSweepTimer: ReturnType<typeof setInterval> | null = null;
  private ageSweepRunning = false;
  private static readonly SESSION_SWEEP_MS = 10_000;
  private static readonly SESSION_SWEEP_DEADLINE_MS = 2_000;
  private sessionSweepTimer: ReturnType<typeof setInterval> | null = null;
  private sessionSweepWatchdog: ReturnType<typeof setTimeout> | null = null;
  private sessionSweepRunning = false;
  private sessionRevocationCleanup?: () => void;
  private presencePrivacyCleanup?: () => void;
  private locationDeliveryCleanup?: () => void;
  private locationDeliveriesInFlight = 0;
  private locationDeliveryStopped = false;
  @Optional()
  @Inject(PresencePrivacyNotifier)
  private readonly presencePrivacy?: PresencePrivacyNotifier;
  private static readonly MAX_SUBJECT_RECHECKS = 64;
  private readonly sessionSubjectChecks = new Set<string>();

  @Optional()
  @Inject(SessionRevocationNotifier)
  private readonly sessionRevocations?: SessionRevocationNotifier;

  @Inject(DataSource)
  private readonly db!: DataSource;

  // Property injection preserves the existing gateway constructor contract.
  @Inject(AdultEligibilityService)
  private readonly adultEligibility!: AdultEligibilityService;

  constructor(
    private readonly presence: PresenceService,
    private readonly discoveryPresence: DiscoveryPresencePublisher,
    private readonly chat: ChatService,
    private readonly chatRealtimeAccess: ChatRealtimeAccessService,
    private readonly locationShare: LocationShareService,
    private readonly notifications: NotificationsService,
    @Inject(forwardRef(() => ChallengesService))
    private readonly challenges: ChallengesService,
    private readonly friends: FriendsService,
    private readonly jwt: JwtService,
    private readonly eventRoomAccess: EventRoomAccessService,
  ) {}

  afterInit(): void {
    if (this.sessionSweepTimer === null) {
      // Namespace middleware completes before Socket.IO accepts a connection.
      // No user room or inbound handler can be reached by an unverified epoch.
      this.server.use((client, next) => {
        void this.authorizeHandshake(client).then(
          () => next(),
          () => next(new Error('Unauthorized')),
        );
      });
      this.installSessionRevocationListener();
      this.locationDeliveryStopped = false;
      const onLocationHint = (hint: LocationUpdateHint): void => { void this.deliverLocalLocationUpdate(hint); };
      const onLifecycleHint = (hint: LocationLifecycleHint): void => { void this.deliverLocalLocationLifecycle(hint); };
      this.server.on('location:delivery-hint', onLocationHint);
      this.server.on('location:lifecycle-hint', onLifecycleHint);
      this.locationDeliveryCleanup = () => {
        this.server.off('location:delivery-hint', onLocationHint);
        this.server.off('location:lifecycle-hint', onLifecycleHint);
      };
      this.presencePrivacyCleanup = this.presencePrivacy?.subscribe(subject => {
        void this.invalidateFriendPresence(subject);
      });
      this.sessionSweepTimer = setInterval(() => {
        void this.sweepSessionSockets();
      }, RealtimeGateway.SESSION_SWEEP_MS);
      this.sessionSweepTimer.unref?.();
    }

    if (adultAgeGateEnabled() && this.ageSweepTimer === null) {
      this.ageSweepTimer = setInterval(() => {
        void this.sweepAdultSockets();
      }, RealtimeGateway.AGE_SWEEP_MS);
      this.ageSweepTimer.unref?.();
    }
  }

  onModuleDestroy(): void {
    this.locationDeliveryStopped = true;
    this.locationDeliveryCleanup?.();
    this.locationDeliveryCleanup = undefined;
    this.presencePrivacyCleanup?.();
    this.presencePrivacyCleanup = undefined;
    this.sessionRevocationCleanup?.();
    this.sessionRevocationCleanup = undefined;
    if (this.ageSweepTimer !== null) {
      clearInterval(this.ageSweepTimer);
      this.ageSweepTimer = null;
    }
    if (this.sessionSweepTimer !== null) {
      clearInterval(this.sessionSweepTimer);
      this.sessionSweepTimer = null;
    }
    if (this.sessionSweepWatchdog !== null) {
      clearTimeout(this.sessionSweepWatchdog);
      this.sessionSweepWatchdog = null;
    }
  }

  /**
   * Revalidate every locally connected socket, including idle recipients that
   * receive outbound events but never send another inbound message. All nodes
   * run their own sweep. Fail closed if DB eligibility cannot be determined.
   */
  async sweepAdultSockets(): Promise<void> {
    if (!adultAgeGateEnabled() || this.ageSweepRunning || !this.server) return;
    this.ageSweepRunning = true;
    try {
      const sockets = await this.server.local.fetchSockets();
      if (sockets.length === 0) return;
      const userIds = [...new Set(
        sockets.map((socket) => socket.data.userId).filter((id): id is string => typeof id === 'string' && id.length > 0),
      )];
      const eligible = await this.adultEligibility.eligibleUserIds(userIds);
      for (const socket of sockets) {
        if (!eligible.has(socket.data.userId)) {
          socket.disconnect(true);
        }
      }
    } catch (error: unknown) {
      this.logger.error('Adult socket eligibility sweep failed; disconnecting local sockets', error);
      // On a DB/adapter failure, no socket may keep receiving room broadcasts.
      this.server.local.disconnectSockets(true);
    } finally {
      this.ageSweepRunning = false;
    }
  }

  private hasUnexpiredCredential(data: SocketData): boolean {
    return boundSocketSessionEpoch(data, isUUID) !== undefined;
  }

  /** Authenticate the signed credential before the namespace sends its connect ACK. */
  async authorizeHandshake(client: G88Socket): Promise<void> {
    const token: unknown = client.handshake.auth?.['token'];
    if (typeof token !== 'string' || token.length === 0) throw new Error('Unauthorized');
    const payload = this.jwt.verify<JwtPayload & { exp?: unknown }>(token, { secret: process.env.JWT_SECRET! });
    const epoch = parseSocketSessionEpoch(payload);
    const expiresAt = epoch.expiresAt;
    await assertCurrentAccessTokenEpoch(this.db, epoch);
    if (adultAgeGateEnabled()) await this.adultEligibility.assertEligible(epoch.subject);
    if (expiresAt <= Date.now() / 1000) throw new Error('Unauthorized');
    client.data.userId = epoch.subject;
    client.data.sessionEpoch = epoch;
    client.data.rooms = new Set();
    client.data.friendPresenceAnnounced = false;
  }

  handleConnection(client: G88Socket): void {
    if (!this.hasUnexpiredCredential(client.data)) {
      client.disconnect(true);
      return;
    }
    const userId = client.data.userId;
    void client.join(this.userRoom(userId));
    this.logger.log(`socket connected: user=${userId} sid=${client.id}`);
  }

  private installSessionRevocationListener(): void {
    // Socket.IO server-side events use the existing environment-scoped Redis
    // adapter. They are hints only: validate against PostgreSQL on every node.
    const onRemote = (subject: string): void => { void this.recheckSessionSubject(subject); };
    this.server.on('auth:session-changed', onRemote);
    const unsubscribe = this.sessionRevocations?.subscribe(subject => {
      onRemote(subject);
      try {
        if (shouldUseSocketIoRedisAdapter()) this.server.serverSideEmit('auth:session-changed', subject);
      } catch {
        this.logger.warn('Socket revocation signal unavailable; using periodic DB verification');
      }
    });
    this.sessionRevocationCleanup = () => {
      unsubscribe?.();
      this.server.off('auth:session-changed', onRemote);
    };
  }

  private async currentCredentialVersions(subjects: string[]): Promise<Map<string, number>> {
    const rows = await this.db.query<Array<{ id: string; auth_version: number }>>(
      'SELECT id, auth_version FROM users WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',
      [subjects],
    );
    return new Map(rows.map(row => [row.id, row.auth_version]));
  }

  private isCurrentCredential(data: SocketData, current: ReadonlyMap<string, number>): boolean {
    return this.hasUnexpiredCredential(data)
      && current.get(data.userId) === data.sessionEpoch?.version;
  }

  private async recheckSessionSubject(subject: unknown): Promise<void> {
    if (typeof subject !== 'string' || !isUUID(subject)
      || this.sessionSubjectChecks.has(subject)
      || this.sessionSubjectChecks.size >= RealtimeGateway.MAX_SUBJECT_RECHECKS) return;

    this.sessionSubjectChecks.add(subject);
    const local = this.server.local.in(this.userRoom(subject));
    try {
      const sockets = await local.fetchSockets();
      if (sockets.length === 0) return;
      const current = await this.currentCredentialVersions([subject]);
      for (const socket of sockets) {
        if (!this.isCurrentCredential(socket.data, current)) socket.disconnect(true);
      }
    } catch {
      local.disconnectSockets(true);
    } finally {
      this.sessionSubjectChecks.delete(subject);
    }
    // A hung or missed hint is bounded independently by the periodic sweep.
  }

  private disconnectUnverifiedLocalSessions(): void {
    this.logger.warn('Socket session verification unavailable; disconnecting local sockets');
    this.server.local.disconnectSockets(true);
  }

  /**
   * PostgreSQL remains authoritative even if Redis pub/sub is unavailable.
   * Check idle outbound recipients independently on every node, with one batch
   * read per sweep. A hung check disconnects local sockets at the deadline;
   * never start overlapping database checks while that query remains pending.
   */
  async sweepSessionSockets(): Promise<void> {
    if (!this.server || this.locationDeliveryStopped) return;
    if (this.sessionSweepRunning) {
      this.disconnectUnverifiedLocalSessions();
      return;
    }
    this.sessionSweepRunning = true;
    let timedOut = false;
    const watchdog = setTimeout(() => {
      timedOut = true;
      if (!this.locationDeliveryStopped) this.disconnectUnverifiedLocalSessions();
    }, RealtimeGateway.SESSION_SWEEP_DEADLINE_MS);
    this.sessionSweepWatchdog = watchdog;
    watchdog.unref?.();
    try {
      const sockets = await this.server.local.fetchSockets();
      if (timedOut || this.locationDeliveryStopped || this.sessionSweepWatchdog !== watchdog) return;
      const candidates = sockets.filter(socket => {
        if (this.hasUnexpiredCredential(socket.data)) return true;
        socket.disconnect(true);
        return false;
      });
      if (candidates.length === 0) return;
      const epochs = candidates.map(socket => boundSocketSessionEpoch(socket.data, isUUID));
      const allowed = await currentSocketSessionIndexes(this.db, epochs);
      if (timedOut || this.locationDeliveryStopped || this.sessionSweepWatchdog !== watchdog) return;
      for (const [index, socket] of candidates.entries()) {
        const previous = epochs[index];
        const current = boundSocketSessionEpoch(socket.data, isUUID);
        if (!allowed.has(index) || !previous || !current || current.subject !== previous.subject
          || current.version !== previous.version || current.expiresAt !== previous.expiresAt) {
          socket.disconnect(true);
        }
      }
    } catch {
      if (!timedOut && !this.locationDeliveryStopped && this.sessionSweepWatchdog === watchdog) {
        this.disconnectUnverifiedLocalSessions();
      }
    } finally {
      clearTimeout(watchdog);
      if (this.sessionSweepWatchdog === watchdog) this.sessionSweepWatchdog = null;
      this.sessionSweepRunning = false;
    }
  }

  async handleDisconnect(client: G88Socket): Promise<void> {
    const userId = client.data.userId;
    if (!userId) return;
    const remaining = await this.server.in(this.userRoom(userId)).fetchSockets().catch(() => {
      // Presence expires by TTL when the cluster cannot confirm that this was the last socket.
      this.logger.warn('Socket.IO could not check cluster presence during disconnect');
      return undefined;
    });
    if (!remaining) return;
    const others = remaining.filter((s) => s.id !== client.id);
    if (others.length === 0) {
      await this.presence.markOffline(userId);
      this.discoveryPresence.clear(userId);
      if (client.data.friendPresenceAnnounced) {
        void this.notifyFriendsPresence(userId, false);
      }
    }
    this.logger.log(`socket disconnected: user=${userId} sid=${client.id}`);
  }

  getConnectedSocketCount(): number {
    return this.server?.engine?.clientsCount ?? 0;
  }

  @SubscribeMessage('presence:update')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async onPresenceUpdate(
    @ConnectedSocket() client: G88Socket,
    @MessageBody() payload: PresenceUpdateDto,
  ): Promise<AckResult<{ cellId: string }>> {
    try {
      const result = await this.presence.heartbeat(client.data.userId, payload.location);
      const newRoom = this.cellRoom(result.cellId);

      void this.discoveryPresence.publishHeartbeat(client.data.userId, {
        lat: result.lat,
        lng: result.lng,
      });

      for (const room of client.data.rooms) {
        if (room.startsWith('cell:')) {
          client.leave(room);
          client.data.rooms.delete(room);
        }
      }
      client.join(newRoom);
      client.data.rooms.add(newRoom);

      // Cell membership is not viewer authorization. Never broadcast user
      // identities or coordinates through the legacy shared presence:delta.
      // DiscoveryPresencePublisher resolves each active viewer independently.

      if (!client.data.friendPresenceAnnounced) {
        client.data.friendPresenceAnnounced = true;
        void this.notifyFriendsPresence(client.data.userId, true);
      }

      return { ok: true, data: { cellId: result.cellId } };
    } catch (err) {
      this.logger.error(`presence:update failed: ${err}`);
      return { ok: false, code: 'presence.failed', message: 'Failed to update presence' };
    }
  }

  @SubscribeMessage('conversation:join')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async onConversationJoin(
    @ConnectedSocket() client: G88Socket,
    @MessageBody() payload: ConversationJoinDto,
  ): Promise<AckResult<{ joined: true }>> {
    const room = this.conversationRoom(payload.conversationId);
    let joinedAndAuthorized = false;
    try {
      const authorized = (await this.authorizedConversationRecipients(payload.conversationId))
        .includes(client.data.userId);
      if (!authorized) {
        return { ok: false, code: 'chat.forbidden', message: 'Not a participant' };
      }

      await client.join(room);

      // A block or group removal may commit between the first authorization
      // and the adapter completing join(). Recheck after joining so a late
      // socket cannot re-enter a revoked room after cluster-wide eviction.
      const stillAuthorized = (await this.authorizedConversationRecipients(payload.conversationId))
        .includes(client.data.userId);
      if (!stillAuthorized) {
        return { ok: false, code: 'chat.forbidden', message: 'Not a participant' };
      }

      client.data.rooms.add(room);
      joinedAndAuthorized = true;
      return { ok: true, data: { joined: true } };
    } catch (err) {
      const { code, message } = extractApiError(err);
      return { ok: false, code, message };
    } finally {
      // An earlier adapter eviction may have failed after membership was revoked.
      // Always discard a stale subscription on denied/failed rejoin, including
      // failures on the first authorization lookup (before join() is called).
      if (!joinedAndAuthorized) {
        await client.leave(room);
        client.data.rooms.delete(room);
      }
    }
  }

  @SubscribeMessage('conversation:leave')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async onConversationLeave(
    @ConnectedSocket() client: G88Socket,
    @MessageBody() payload: ConversationLeaveDto,
  ): Promise<AckResult<{ left: true }>> {
    const room = this.conversationRoom(payload.conversationId);
    client.leave(room);
    client.data.rooms.delete(room);
    return { ok: true, data: { left: true } };
  }

  @SubscribeMessage('event:join')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async onEventJoin(
    @ConnectedSocket() client: G88Socket,
    @MessageBody() payload: EventRoomDto,
  ): Promise<AckResult<{ joined: true }>> {
    let pendingRoom: string | null = null;
    try {
      if (!(await this.eventRoomAccess.canView(client.data.userId, payload.eventId))) {
        return { ok: false, code: 'event.not_found', message: 'Event unavailable' };
      }

      const room = this.eventRoom(payload.eventId);
      pendingRoom = room;
      await client.join(room);

      // A block or event-visibility change can commit while the adapter joins.
      // Recheck after join; never leave a rejected socket subscribed.
      if (!(await this.eventRoomAccess.canView(client.data.userId, payload.eventId))) {
        return { ok: false, code: 'event.not_found', message: 'Event unavailable' };
      }

      client.data.rooms.add(room);
      pendingRoom = null;
      return { ok: true, data: { joined: true } };
    } catch (err) {
      this.logger.error(`event:join access check failed: ${err}`);
      return { ok: false, code: 'event.unavailable', message: 'Event unavailable' };
    } finally {
      if (pendingRoom !== null) {
        try {
          await client.leave(pendingRoom);
        } catch (err) {
          // If the adapter cannot remove the unauthorized room, terminate
          // the socket rather than risk delivering private event deltas.
          this.logger.error(`event:join rollback failed: ${err}`);
          client.disconnect(true);
        }
        client.data.rooms.delete(pendingRoom);
      }
    }
  }

  @SubscribeMessage('event:leave')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async onEventLeave(
    @ConnectedSocket() client: G88Socket,
    @MessageBody() payload: EventRoomDto,
  ): Promise<AckResult<{ left: true }>> {
    const room = this.eventRoom(payload.eventId);
    client.leave(room);
    client.data.rooms.delete(room);
    return { ok: true, data: { left: true } };
  }

  private async termsDenial(userId: string): Promise<{ ok: false; code: string; message: string } | null> {
    if (!ugcTermsAcceptanceEnabled()) return null;
    try {
      if (await new UgcTermsAcceptanceService(this.db).hasCurrentAcceptance(userId)) return null;
      return { ok: false, code: 'legal.terms_acceptance_required', message: 'Accept the current NEXUS Terms before creating user content.' };
    } catch {
      this.logger.warn('Socket Terms acceptance verification unavailable');
      return { ok: false, code: 'legal.terms_acceptance_unavailable', message: 'Could not verify the current Terms. Try again.' };
    }
  }

  @SubscribeMessage('chat:send')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async onChatSend(
    @ConnectedSocket() client: G88Socket,
    @MessageBody() payload: ChatSendDto,
  ): Promise<AckResult<ChatMessageEvent>> {
    if (!client.rooms.has(this.conversationRoom(payload.conversationId))) {
      return { ok: false, code: 'chat.forbidden', message: 'Join the conversation first' };
    }

    try {
      const denial = await this.termsDenial(client.data.userId);
      if (denial) return denial;
      const msg = await this.chat.persist(
        payload.conversationId,
        client.data.userId,
        payload.body,
      );

      await this.emitChatMessageToParticipants(msg);
      void this.pushToOfflineParticipants(payload.conversationId, client.data.userId, msg.body);
      void this.challenges
        .increment(client.data.userId, 'chat_sent')
        .catch((err) => this.logger.error(`challenge chat_sent failed: ${err}`));

      return { ok: true, data: msg };
    } catch (err) {
      const { code, message } = extractApiError(err);
      if (!(err instanceof ForbiddenException) && !(err instanceof NotFoundException)) {
        this.logger.error(`chat:send failed: ${err}`);
      }
      return { ok: false, code: code === 'unknown_error' ? 'chat.failed' : code, message };
    }
  }

  @SubscribeMessage('location:share:start')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async onLocationShareStart(
    @ConnectedSocket() client: G88Socket,
    @MessageBody() payload: LocationShareStartDto,
  ): Promise<AckResult<LocationShareSession>> {
    if (!client.rooms.has(this.conversationRoom(payload.conversationId))) {
      return { ok: false, code: 'chat.forbidden', message: 'Join the conversation first' };
    }

    try {
      const denial = await this.termsDenial(client.data.userId);
      if (denial) return denial;
      const { session, message } = await this.locationShare.start(
        client.data.userId,
        payload.conversationId,
        payload.duration,
        payload.location,
      );

      await this.publishLocationLifecycle({
        kind: 'started', conversationId: payload.conversationId, sessionId: session.id, messageId: message.id,
      });
      void this.pushToOfflineParticipants(
        payload.conversationId,
        client.data.userId,
        message.body,
        true,
      );
      return { ok: true, data: session };
    } catch (err) {
      const { code, message } = extractApiError(err);
      if (code === 'unknown_error') {
        this.logger.error(`location:share:start failed: ${err}`);
      }
      return { ok: false, code, message };
    }
  }

  @SubscribeMessage('location:share:update')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async onLocationShareUpdate(
    @ConnectedSocket() client: G88Socket,
    @MessageBody() payload: LocationShareUpdateDto,
  ): Promise<AckResult<{ updatedAt: string }>> {
    try {
      const denial = await this.termsDenial(client.data.userId);
      if (denial) return denial;
      const { updatedAt, conversationId } = await this.locationShare.update(
        client.data.userId,
        payload.sessionId,
        payload.location,
      );
      const recipients = await this.authorizedConversationRecipients(conversationId, true);
      if (recipients.length > 0) {
        const hint = { conversationId, sessionId: payload.sessionId, updatedAt };
        // Never send precise coordinates through the Redis adapter.
        try {
          if (shouldUseSocketIoRedisAdapter()) this.server.serverSideEmit('location:delivery-hint', hint);
        } catch {
          this.logger.warn('Location update hint unavailable; no remote coordinates delivered');
        }
        await this.deliverLocalLocationUpdate(hint, recipients);
      }
      return { ok: true, data: { updatedAt } };
    } catch (err) {
      const { code, message } = extractApiError(err);
      if (code === 'unknown_error') {
        this.logger.error(`location:share:update failed: ${err}`);
      }
      return { ok: false, code, message };
    }
  }

  private async deliverLocalLocationUpdate(hint: LocationUpdateHint, knownRecipients?: string[]): Promise<void> {
    if (!hint || !isUUID(hint.conversationId) || !isUUID(hint.sessionId) || !this.validLocationTimestamp(hint.updatedAt)) return;
    await this.deliverLocalLocationSnapshot(hint.conversationId, knownRecipients,
      userId => this.locationShare.findUpdateForDelivery(hint.conversationId, hint.sessionId, userId, hint.updatedAt),
      (socketId, event) => this.server.local.to(socketId).emit('location:share:update', event));
  }

  private validLocationTimestamp(value: unknown): value is string {
    return typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
  }

  private async publishLocationLifecycle(hint: LocationLifecycleHint): Promise<void> {
    const recipients = await this.authorizedConversationRecipients(hint.conversationId, true);
    if (!recipients.length) return;
    try {
      if (shouldUseSocketIoRedisAdapter()) this.server.serverSideEmit('location:lifecycle-hint', hint);
    } catch {
      this.logger.warn('Location lifecycle hint unavailable; no remote payload delivered');
    }
    await this.deliverLocalLocationLifecycle(hint, recipients);
  }

  private async deliverLocalLocationLifecycle(hint: LocationLifecycleHint, knownRecipients?: string[]): Promise<void> {
    if (!hint || !isUUID(hint.conversationId) || !isUUID(hint.sessionId)) return;
    if (hint.kind === 'started' && isUUID(hint.messageId)) {
      await this.deliverLocalLocationSnapshot(hint.conversationId, knownRecipients,
        userId => this.locationShare.findStartForDelivery(hint.conversationId, hint.sessionId, userId, hint.messageId),
        (socketId, event) => {
          const target = this.server.local.to(socketId);
          target.emit('location:share:started', event);
          target.emit('chat:message', event.message);
        });
    } else if (hint.kind === 'ended' && this.validLocationTimestamp(hint.endedAt)) {
      await this.deliverLocalLocationSnapshot(hint.conversationId, knownRecipients,
        userId => this.locationShare.findEndedForDelivery(hint.conversationId, hint.sessionId, userId, hint.endedAt),
        (socketId, event) => this.server.local.to(socketId).emit('location:share:ended', event));
    }
  }

  private hasMatchingLocationCredential(data: SocketData, credentialVersion: number): boolean {
    return this.hasUnexpiredCredential(data) && data.sessionEpoch?.version === credentialVersion;
  }

  private deliverLocationToCurrentSockets<T>(
    sockets: readonly LocationDeliverySocket[],
    snapshot: { event: T; credentialVersion: number },
    deliver: (socketId: string, event: T) => void,
  ): void {
    // Recheck each socket immediately before delivery, including expiry during the snapshot read.
    for (const socket of sockets) {
      if (!this.hasMatchingLocationCredential(socket.data, snapshot.credentialVersion)) {
        socket.disconnect(true);
        continue;
      }
      deliver(socket.id, snapshot.event);
    }
  }

  private async deliverLocalLocationSnapshot<T>(
    conversationId: string,
    knownRecipients: string[] | undefined,
    resolve: (viewerId: string) => Promise<{ event: T; credentialVersion: number } | null>,
    deliver: (socketId: string, event: T) => void,
  ): Promise<void> {
    if (this.locationDeliveryStopped || this.locationDeliveriesInFlight >= 8) return;
    this.locationDeliveriesInFlight += 1;
    const began = performance.now();
    const live = () => !this.locationDeliveryStopped && performance.now() - began <= 2_000;
    try {
      const recipients = knownRecipients ?? await this.authorizedConversationRecipients(conversationId, true);
      if (!live() || !recipients.length) return;
      const sockets = await this.server.local.in(recipients.map(id => this.userRoom(id))).fetchSockets();
      for (const userId of recipients) {
        const local = sockets.filter(socket => socket.data.userId === userId && this.hasUnexpiredCredential(socket.data));
        if (!local.length || !live()) continue;
        if (adultAgeGateEnabled()) await this.adultEligibility.assertEligible(userId);
        if (!live()) return;
        const snapshot = await resolve(userId);
        if (!snapshot || !live()) continue;
        this.deliverLocationToCurrentSockets(local, snapshot, deliver);
      }
    } catch {
      this.logger.warn('Location delivery authorization failed; dropping payload');
    } finally {
      this.locationDeliveriesInFlight -= 1;
    }
  }

  @SubscribeMessage('location:share:stop')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async onLocationShareStop(
    @ConnectedSocket() client: G88Socket,
    @MessageBody() payload: LocationShareStopDto,
  ): Promise<AckResult<{ ended: true }>> {
    try {
      const { conversationId, endedAt } = await this.locationShare.stop(
        client.data.userId,
        payload.sessionId,
      );
      await this.emitLocationShareEnded(conversationId, payload.sessionId, 'stopped', endedAt);
      return { ok: true, data: { ended: true } };
    } catch (err) {
      const { code, message } = extractApiError(err);
      if (code === 'unknown_error') {
        this.logger.error(`location:share:stop failed: ${err}`);
      }
      return { ok: false, code, message };
    }
  }

  async emitWaveReceived(toUserId: string, evt: WaveReceivedEvent): Promise<void> {
    this.server.to(this.userRoom(toUserId)).emit('wave:received', evt);
  }

  async emitConversationOpened(
    conversationId: string,
    participantIds: string[],
    triggeringWaveId: string,
  ): Promise<void> {
    for (const userId of participantIds) {
      this.server.to(this.userRoom(userId)).emit('conversation:opened', {
        conversationId,
        participantIds,
        triggeringWaveId,
      });
    }
  }

  async emitGiftReceived(toUserId: string, evt: GiftReceivedEvent): Promise<void> {
    this.server.to(this.userRoom(toUserId)).emit('gift:received', evt);
  }

  async emitAchievementUnlocked(toUserId: string, evt: AchievementUnlockedEvent): Promise<void> {
    this.server.to(this.userRoom(toUserId)).emit('achievement:unlocked', evt);
  }

  async emitLevelUp(toUserId: string, evt: LevelUpEvent): Promise<void> {
    this.server.to(this.userRoom(toUserId)).emit('level:up', evt);
  }

  async emitChallengeCompleted(toUserId: string, evt: ChallengeCompletedEvent): Promise<void> {
    this.server.to(this.userRoom(toUserId)).emit('challenge:completed', evt);
  }

  async emitLeaderboardRankUp(toUserId: string, evt: LeaderboardRankUpEvent): Promise<void> {
    this.server.to(this.userRoom(toUserId)).emit('leaderboard:rank_up', evt);
  }

  /**
   * Room membership is not a permanent authorization grant. Recheck the
   * current DB access policy for every recipient immediately before sending
   * an event delta, including sockets connected to other adapter nodes.
   *
   * Errors are swallowed after logging: broadcasting is best-effort and a
   * failed realtime fanout must never roll back an already-committed vote.
   */
  private async emitAuthorizedEventDelta(
    eventId: string,
    deliver: (socketId: string) => void,
    question?: { authorId?: string; questionId?: string },
  ): Promise<void> {
    try {
      const sockets = await this.server.in(this.eventRoom(eventId)).fetchSockets();
      if (sockets.length === 0) return;

      const viewerIds = sockets.map((socket) => socket.data.userId).filter(Boolean);
      const allowed = await this.eventRoomAccess.authorizedViewerIds(
        eventId,
        viewerIds,
        question,
      );

      for (const socket of sockets) {
        if (allowed.has(socket.data.userId)) {
          // Target the authorized socket, never the entire stale event room.
          deliver(socket.id);
        }
      }
    } catch (err) {
      this.logger.error(`event delta delivery authorization failed: ${err}`);
    }
  }

  async emitEventPoll(delta: EventPollDelta): Promise<void> {
    await this.emitAuthorizedEventDelta(
      delta.eventId,
      (socketId) => this.server.to(socketId).emit('event:poll', delta),
    );
  }

  async emitEventQuestion(delta: EventQuestionDelta): Promise<void> {
    await this.emitAuthorizedEventDelta(
      delta.eventId,
      (socketId) => this.server.to(socketId).emit('event:question', delta),
      { authorId: delta.userId },
    );
  }

  async emitEventQuestionUpvote(delta: EventQuestionUpvoteDelta): Promise<void> {
    await this.emitAuthorizedEventDelta(
      delta.eventId,
      (socketId) => this.server.to(socketId).emit('event:question:upvote', delta),
      { questionId: delta.questionId },
    );
  }

  emitStoryNew(evt: StoryNewEvent): void {
    this.server.to(this.cellRoom(evt.cellId)).emit('story:new', evt);
  }

  async emitLocationShareEnded(
    conversationId: string,
    sessionId: string,
    _reason: 'expired' | 'timeout' | 'blocked' | 'conversation_closed' | 'stopped',
    endedAt: string,
  ): Promise<void> {
    // The destination re-reads the committed reason, rather than trusting a hint.
    await this.publishLocationLifecycle({ kind: 'ended', conversationId, sessionId, endedAt });
  }

  async emitFriendRequest(toUserId: string, evt: FriendRequestEvent): Promise<void> {
    this.server.to(this.userRoom(toUserId)).emit('friend:request', evt);
  }

  async emitFriendAccepted(toUserId: string, evt: FriendAcceptedEvent): Promise<void> {
    this.server.to(this.userRoom(toUserId)).emit('friend:accepted', evt);
  }

  async emitWaveMutual(
    toUserId: string,
    evt: {
      conversationId: string;
      waveId: string;
      createdAt: string;
      peerUserId: string;
    },
  ): Promise<void> {
    this.server.to(this.userRoom(toUserId)).emit('wave:mutual', evt);
  }

  async emitDatingMatchCreated(
    toUserId: string,
    evt: {
      peerUserId: string;
      peerDisplayName: string;
      peerAvatarUrl: string | null;
      datingConversationId: string;
      createdAt: string;
    },
  ): Promise<void> {
    if (!datingFeatureEnabled()) return;
    this.server.to(this.userRoom(toUserId)).emit('dating:match_created', evt);
  }

  async emitDatingLikeReceived(
    toUserId: string,
    evt: {
      likeId: string;
      fromUser: {
        id: string;
        displayName: string;
        avatarUrl: string | null;
      };
      createdAt: string;
    },
  ): Promise<void> {
    if (!datingFeatureEnabled()) return;
    this.server.to(this.userRoom(toUserId)).emit('dating:like_received', evt);
  }

  private async invalidateFriendPresence(userId: string): Promise<void> {
    try {
      const recipients = await this.friends.listPresenceInvalidationRecipients(userId);
      for (const recipient of recipients) {
        this.server.to(this.userRoom(recipient)).emit('friend:presence:invalidated');
      }
    } catch {
      this.logger.warn('Friend presence invalidation failed; clients must reconcile via REST');
    }
  }

  private async notifyFriendsPresence(userId: string, online: boolean): Promise<void> {
    try {
      const friendIds = await this.friends.listAuthorizedPresenceRecipients(userId);
      for (const friendId of friendIds) {
        this.server.to(this.userRoom(friendId)).emit('friend:presence', {
          userId,
          online,
        });
      }
    } catch (err) {
      this.logger.error(`notifyFriendsPresence failed user=${userId}: ${err}`);
    }
  }

  /** Recipient authorization is checked at emission time, not at room join time. */
  private authorizedConversationRecipients(
    conversationId: string,
    dmOnly = false,
  ): Promise<string[]> {
    return this.chatRealtimeAccess.getRecipientIds(conversationId, dmOnly);
  }

  private async emitChatMessageToParticipants(message: ChatMessageEvent): Promise<void> {
    // Never fall back to a stale conversation room after authorization lookup fails.
    const recipients = await this.authorizedConversationRecipients(message.conversationId);
    if (!recipients.length) return;
    try {
      const allowedRecipients = new Set(recipients);
      const sockets = await this.server.in([...allowedRecipients].map(id => this.userRoom(id))).fetchSockets();
      const candidates = sockets.map(socket => {
        if (!allowedRecipients.has(socket.data.userId) || !this.hasUnexpiredCredential(socket.data)) return undefined;
        return boundSocketSessionEpoch(socket.data, isUUID);
      });
      const allowed = await currentSocketSessionIndexes(this.db, candidates);
      // A room or a user ID is not a credential: check each socket independently.
      for (const [index, socket] of sockets.entries()) {
        const candidate = candidates[index];
        if (!candidate || !allowed.has(index) || !this.hasUnexpiredCredential(socket.data)) continue;
        const current = boundSocketSessionEpoch(socket.data, isUUID);
        if (!current || current.subject !== candidate.subject || current.version !== candidate.version
          || current.expiresAt !== candidate.expiresAt) continue;
        this.server.to(socket.id).emit('chat:message', message);
      }
    } catch {
      this.logger.warn('Chat recipient credential verification unavailable; dropping realtime delivery');
    }
  }

  private async pushToOfflineParticipants(
    conversationId: string,
    senderId: string,
    body: string,
    dmOnly = false,
  ): Promise<void> {
    try {
      const participantIds = await this.authorizedConversationRecipients(conversationId, dmOnly);
      for (const recipientId of participantIds) {
        if (recipientId === senderId) continue;
        const sockets = await this.server.in(this.userRoom(recipientId)).fetchSockets();
        if (sockets.length === 0) {
          // The cluster lookup is asynchronous: membership or blocks may have changed.
          // Reauthorize before handing off to push delivery; this is not an atomic
          // guarantee across PostgreSQL, Redis and the external notification provider.
          const currentRecipients = await this.authorizedConversationRecipients(conversationId, dmOnly);
          if (!currentRecipients.includes(senderId)) return;
          if (!currentRecipients.includes(recipientId)) continue;
          await this.notifications.notifyMessageFrom(recipientId, senderId, body, conversationId);
        }
      }
    } catch (err) {
      this.logger.error(`pushToOfflineParticipants failed: ${err}`);
    }
  }

  private userRoom(userId: string): string {
    return `user:${userId}`;
  }
  private cellRoom(cellId: string): string {
    return `cell:${cellId}`;
  }
  private conversationRoom(convoId: string): string {
    return `convo:${convoId}`;
  }
  private eventRoom(eventId: string): string {
    return `event:${eventId}`;
  }
}
