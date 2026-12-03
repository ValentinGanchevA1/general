import {
  ForbiddenException,
  GoneException,
  Inject,
  Logger,
  OnModuleDestroy,
  NotFoundException,
  UseGuards,
  UsePipes,
  ValidationPipe,
  forwardRef,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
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
import { assertCurrentAccessTokenEpoch } from '../modules/auth/access-token-epoch';
import { currentSocketSessionIndexes, parseSocketSessionEpoch } from './socket-session-epoch';
import { AdultEligibilityService, adultAgeGateEnabled } from '../modules/auth/adult-eligibility.service';
import { UgcTermsAcceptanceService, ugcTermsAcceptanceEnabled } from '../modules/auth/ugc-terms-acceptance.service';
import { corsOrigins } from '../common/cors-origins';
import { datingFeatureEnabled } from '../modules/dating/dating-feature';

type G88Server = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type G88Socket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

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
  private sessionSweepTimer: ReturnType<typeof setInterval> | null = null;
  private sessionSweepRunning = false;

  // Property injection preserves the existing gateway constructor contract.
  @Inject(AdultEligibilityService)
  private readonly adultEligibility!: AdultEligibilityService;

  @InjectDataSource()
  private readonly sessionDb!: DataSource;

  @Inject(UgcTermsAcceptanceService)
  private readonly ugcTermsAcceptance!: UgcTermsAcceptanceService;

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
      this.sessionSweepTimer = setInterval(() => {
        void this.sweepCredentialSessions();
      }, RealtimeGateway.SESSION_SWEEP_MS);
      this.sessionSweepTimer.unref?.();
    }
    if (!adultAgeGateEnabled() || this.ageSweepTimer !== null) return;

    this.ageSweepTimer = setInterval(() => {
      void this.sweepAdultSockets();
    }, RealtimeGateway.AGE_SWEEP_MS);
    this.ageSweepTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.sessionSweepTimer !== null) {
      clearInterval(this.sessionSweepTimer);
      this.sessionSweepTimer = null;
    }
    if (this.ageSweepTimer !== null) {
      clearInterval(this.ageSweepTimer);
      this.ageSweepTimer = null;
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

  /** Independent of age policy. Each node checks its local sessions. */
  async sweepCredentialSessions(): Promise<void> {
    if (this.sessionSweepRunning || !this.server) return;
    this.sessionSweepRunning = true;
    try {
      const sockets = await this.server.local.fetchSockets();
      const candidates = sockets.map(socket => {
        const session = socket.data.sessionEpoch;
        return session?.subject === socket.data.userId ? session : undefined;
      });
      const allowed = await currentSocketSessionIndexes(this.sessionDb, candidates);
      for (const [index, socket] of sockets.entries()) {
        if (!allowed.has(index)) socket.disconnect(true);
      }
    } catch {
      this.logger.error('Socket credential sweep unavailable; disconnecting local sockets');
      this.server.local.disconnectSockets(true);
    } finally {
      this.sessionSweepRunning = false;
    }
  }

  async handleConnection(client: G88Socket): Promise<void> {
    const token: unknown = client.handshake.auth?.['token'];
    if (typeof token !== 'string' || !token) {
      client.disconnect(true);
      return;
    }
    // Initialize connection-scoped state before the first asynchronous check.
    client.data.rooms = new Set();
    client.data.friendPresenceAnnounced = false;
    try {
      const payload: unknown = this.jwt.verify(token, { secret: process.env.JWT_SECRET! });
      const epoch = parseSocketSessionEpoch(payload);
      await assertCurrentAccessTokenEpoch(this.sessionDb, epoch);
      if (adultAgeGateEnabled()) {
        await this.adultEligibility.assertEligible(epoch.subject);
      }
      if (!client.connected) return;
      client.data.userId = epoch.subject;
      await client.join(this.userRoom(epoch.subject));
      // Adapter join can yield; recheck the epoch before considering the
      // connection admitted. On denial, disconnect removes all joined rooms.
      await assertCurrentAccessTokenEpoch(this.sessionDb, epoch);
      if (!client.connected) return;
      if (epoch.expiresAt <= Math.floor(Date.now() / 1000)) {
        client.disconnect(true);
        return;
      }
      client.data.sessionEpoch = epoch;
      this.logger.log(`socket connected: user=${epoch.subject} sid=${client.id}`);
    } catch {
      client.disconnect(true);
    }
  }

  async handleDisconnect(client: G88Socket): Promise<void> {
    const userId = client.data.userId;
    if (!userId) return;
    const remaining = await this.server.in(this.userRoom(userId)).fetchSockets();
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

      if (result.prevCellId) {
        this.server.to(this.cellRoom(result.prevCellId)).emit('presence:delta', {
          cellId: result.prevCellId,
          added: [],
          removed: [client.data.userId],
        });
        this.server.to(newRoom).emit('presence:delta', {
          cellId: result.cellId,
          added: [{ userId: client.data.userId, ...approximatePublicLocation(result.lat, result.lng) }],
          removed: [],
        });
      }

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

  @SubscribeMessage('chat:send')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async onChatSend(
    @ConnectedSocket() client: G88Socket,
    @MessageBody() payload: ChatSendDto,
  ): Promise<AckResult<ChatMessageEvent>> {
    if (ugcTermsAcceptanceEnabled()) {
      try {
        const accepted = await this.ugcTermsAcceptance.hasCurrentAcceptance(client.data.userId);
        if (!accepted) {
          return {
            ok: false,
            code: 'legal.terms_acceptance_required',
            message: 'Accept the current NEXUS Terms before sending a message.',
          };
        }
      } catch {
        this.logger.error('chat Terms acceptance check failed');
        return {
          ok: false,
          code: 'legal.terms_acceptance_unavailable',
          message: 'Could not verify the current Terms. Try again.',
        };
      }
    }
    if (!client.rooms.has(this.conversationRoom(payload.conversationId))) {
      return { ok: false, code: 'chat.forbidden', message: 'Join the conversation first' };
    }

    try {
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

  private async locationTermsDenial(
    userId: string,
  ): Promise<{ ok: false; code: string; message: string } | null> {
    if (!ugcTermsAcceptanceEnabled()) return null;
    try {
      if (await this.ugcTermsAcceptance.hasCurrentAcceptance(userId)) return null;
      return {
        ok: false,
        code: 'legal.terms_acceptance_required',
        message: 'Accept the current NEXUS Terms before sharing live location.',
      };
    } catch {
      this.logger.error('location Terms acceptance check failed');
      return {
        ok: false,
        code: 'legal.terms_acceptance_unavailable',
        message: 'Could not verify the current Terms. Try again.',
      };
    }
  }

  @SubscribeMessage('location:share:start')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  async onLocationShareStart(
    @ConnectedSocket() client: G88Socket,
    @MessageBody() payload: LocationShareStartDto,
  ): Promise<AckResult<LocationShareSession>> {
    const termsDenial = await this.locationTermsDenial(client.data.userId);
    if (termsDenial) return termsDenial;

    if (!client.rooms.has(this.conversationRoom(payload.conversationId))) {
      return { ok: false, code: 'chat.forbidden', message: 'Join the conversation first' };
    }

    try {
      const { session, message } = await this.locationShare.start(
        client.data.userId,
        payload.conversationId,
        payload.duration,
        payload.location,
      );

      const recipients = await this.authorizedConversationRecipients(
        payload.conversationId,
        true,
      );
      await this.deliverToCurrentSessions(recipients, socketId => {
        this.server.to(socketId).emit('location:share:started', { session, message });
        this.server.to(socketId).emit('chat:message', message);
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
    const termsDenial = await this.locationTermsDenial(client.data.userId);
    if (termsDenial) return termsDenial;

    try {
      const { updatedAt, conversationId } = await this.locationShare.update(
        client.data.userId,
        payload.sessionId,
        payload.location,
      );
      await this.deliverToCurrentSessions(
        await this.authorizedConversationRecipients(conversationId, true),
        socketId => this.server.to(socketId).emit('location:share:update', {
          sessionId: payload.sessionId,
          conversationId,
          location: payload.location,
          updatedAt,
        }),
      );
      return { ok: true, data: { updatedAt } };
    } catch (err) {
      const { code, message } = extractApiError(err);
      if (code === 'unknown_error') {
        this.logger.error(`location:share:update failed: ${err}`);
      }
      return { ok: false, code, message };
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
      await this.deliverToCurrentSessions(
        await this.authorizedConversationRecipients(conversationId, true),
        socketId => this.server.to(socketId).emit('location:share:ended', {
          sessionId: payload.sessionId,
          conversationId,
          reason: 'stopped',
          endedAt,
        }),
      );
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
    reason: 'expired' | 'timeout' | 'blocked' | 'conversation_closed' | 'stopped',
    endedAt: string,
  ): Promise<void> {
    const recipients = await this.authorizedConversationRecipients(conversationId, true);
    await this.deliverToCurrentSessions(recipients, socketId => {
      this.server.to(socketId).emit('location:share:ended', {
        sessionId,
        conversationId,
        reason,
        endedAt,
      });
    });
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

  private async notifyFriendsPresence(userId: string, online: boolean): Promise<void> {
    try {
      if (online && !(await this.friends.friendsSeeOnlineStatus(userId))) {
        return;
      }
      const friendIds = await this.friends.listFriendIds(userId);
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
    await this.deliverToCurrentSessions(recipients, socketId => {
      this.server.to(socketId).emit('chat:message', message);
    });
  }

  /** Best-effort fanout after persistence: never fall back to a user room on failure. */
  private async deliverToCurrentSessions(
    recipientIds: readonly string[],
    deliver: (socketId: string) => void,
  ): Promise<void> {
    if (recipientIds.length === 0) return;
    try {
      const recipients = new Set(recipientIds);
      const sockets = await this.server.in([...recipients].map(id => this.userRoom(id))).fetchSockets();
      const candidates = sockets.map(socket => {
        const session = socket.data.sessionEpoch;
        return recipients.has(socket.data.userId) && session?.subject === socket.data.userId
          ? session : undefined;
      });
      const allowed = await currentSocketSessionIndexes(this.sessionDb, candidates);
      for (const [index, socket] of sockets.entries()) {
        if (allowed.has(index)) deliver(socket.id);
      }
    } catch {
      this.logger.error('Private realtime delivery authorization unavailable');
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
