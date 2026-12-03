import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getDataSourceToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import { EventsService } from './events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';

/** A queryRunner whose query() drains a pre-seeded result queue (FIFO). */
function makeQueryRunner(results: unknown[]) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const query = jest.fn((sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    return Promise.resolve(results.shift() ?? []);
  });
  const runner = {
    connect: jest.fn().mockResolvedValue(undefined),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    commitTransaction: jest.fn().mockResolvedValue(undefined),
    rollbackTransaction: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
    query,
  };
  return { runner, query, calls };
}

describe('EventsService', () => {
  let service: EventsService;
  let query: jest.Mock;
  let createQueryRunner: jest.Mock;
  let realtime: {
    emitEventPoll: jest.Mock;
    emitEventQuestion: jest.Mock;
    emitEventQuestionUpvote: jest.Mock;
  };

  async function build(): Promise<void> {
    query = jest.fn().mockResolvedValue([]);
    createQueryRunner = jest.fn();
    realtime = {
      emitEventPoll: jest.fn(),
      emitEventQuestion: jest.fn(),
      emitEventQuestionUpvote: jest.fn(),
    };
    const mod = await Test.createTestingModule({
      providers: [
        EventsService,
        {
          provide: getDataSourceToken(),
          useValue: { query, createQueryRunner } as unknown as DataSource,
        },
        { provide: NotificationsService, useValue: { notifyEventNearby: jest.fn().mockResolvedValue(undefined) } },
        { provide: RealtimeGateway, useValue: realtime as unknown as RealtimeGateway },
      ],
    }).compile();
    service = mod.get(EventsService);
  }

  beforeEach(build);

  const future = new Date(Date.now() + 86_400_000).toISOString();
  const loc = { lat: 43.2, lng: 27.9 };

  const expectBilateralBlockPredicate = (sql: string, other: string): void => {
    expect(sql).toContain('user_blocks');
    expect(sql).toContain(`blocked_id = ${other}`);
    expect(sql).toContain(`blocker_id = ${other}`);
  };

  describe('create', () => {
    it('rejects a start time in the past', async () => {
      await expect(
        service.create('h1', {
          title: 'X',
          startsAt: new Date(Date.now() - 1000).toISOString(),
          location: loc,
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(query).not.toHaveBeenCalled();
    });

    it('rejects an end time before the start time', async () => {
      await expect(
        service.create('h1', {
          title: 'X',
          startsAt: future,
          endsAt: new Date(Date.parse(future) - 1000).toISOString(),
          location: loc,
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('inserts the event and returns a summary', async () => {
      query.mockResolvedValueOnce([
        {
          id: 'e1', host_id: 'h1', title: 'X', description: null, cover_url: null,
          starts_at: new Date(future), ends_at: null, capacity: null,
          attendee_count: 0, visibility: 'public', lat: 43.2, lng: 27.9,
        },
      ]);
      const res = await service.create('h1', { title: 'X', startsAt: future, location: loc } as never);
      expect(res).toMatchObject({ id: 'e1', hostId: 'h1', attendeeCount: 0, myRsvp: null });
      expect(res.location).toEqual(loc);
    });
  });

  describe('block isolation', () => {
    it('filters events hosted by either side of a block from nearby results', async () => {
      query.mockResolvedValueOnce([]);

      await service.nearby('viewer', { location: loc } as never);

      const [sql, params] = query.mock.calls[0]!;
      expectBilateralBlockPredicate(String(sql), 'e.host_id');
      expect(params[0]).toBe('viewer');
    });

    it('treats a blocked host event as not found on detail and does not load attendees', async () => {
      query.mockResolvedValueOnce([]);

      await expect(service.detail('viewer', 'e1')).rejects.toBeInstanceOf(NotFoundException);

      expect(query).toHaveBeenCalledTimes(1);
      const [sql] = query.mock.calls[0]!;
      expectBilateralBlockPredicate(String(sql), 'e.host_id');
    });

    it('filters blocked attendees from an otherwise accessible event detail', async () => {
      query
        .mockResolvedValueOnce([{
          id: 'e1', host_id: 'h1', title: 'X', description: null, cover_url: null,
          starts_at: new Date(future), ends_at: null, capacity: null,
          attendee_count: 1, visibility: 'public', lat: 43.2, lng: 27.9,
          my_rsvp: null, host_display_name: 'Host', host_avatar_url: null,
        }])
        .mockResolvedValueOnce([]);

      await service.detail('viewer', 'e1');

      const [sql, params] = query.mock.calls[1]!;
      expectBilateralBlockPredicate(String(sql), 'a.user_id');
      expect(params).toEqual(['e1', 'viewer', 50]);
    });
  });

  describe('rsvp', () => {
    it.each(['going', 'maybe', 'declined'] as const)(
      'rejects a post-end %s RSVP before touching attendance',
      async (status) => {
        const { runner, calls } = makeQueryRunner([
          [{ id: 'e1', host_id: 'h1', capacity: 10, visibility: 'public', is_ended: true }],
        ]);
        createQueryRunner.mockReturnValue(runner);

        await expect(service.rsvp('u1', 'e1', { status } as never))
          .rejects.toMatchObject({
            response: {
              code: 'event.ended',
              message: 'This event has ended. RSVP changes are unavailable.',
            },
          });

        expect(calls).toHaveLength(1);
        expect(calls[0]?.sql).toContain('COALESCE(e.ends_at <= clock_timestamp(), false) AS is_ended');
        expect(calls[0]?.sql).toContain('FOR UPDATE');
        expect(calls[0]?.params).toEqual(['e1', 'u1']);
        expect(runner.commitTransaction).not.toHaveBeenCalled();
        expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
        expect(runner.release).toHaveBeenCalledTimes(1);
      },
    );

    it('allows existing open-ended events without inventing a forced end time', async () => {
      const { runner } = makeQueryRunner([
        [{ id: 'e1', host_id: 'h1', capacity: null, visibility: 'public', is_ended: false }],
        [],
        [],
        [],
        [{ attendee_count: 1 }],
      ]);
      createQueryRunner.mockReturnValue(runner);

      await expect(service.rsvp('u1', 'e1', { status: 'going' } as never))
        .resolves.toEqual({ eventId: 'e1', status: 'going', attendeeCount: 1 });
      expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
    });

    it('rejects when the event is at capacity and the user is newly going', async () => {
      const { runner } = makeQueryRunner([
        [{ id: 'e1', host_id: 'h1', capacity: 2, visibility: 'public' }], // SELECT ... FOR UPDATE
        [], // existing attendee row (none)
        [{ going: 2 }], // current going count
      ]);
      createQueryRunner.mockReturnValue(runner);

      await expect(
        service.rsvp('u1', 'e1', { status: 'going' } as never),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(runner.rollbackTransaction).toHaveBeenCalled();
    });

    it('upserts the RSVP and returns the refreshed count', async () => {
      const { runner } = makeQueryRunner([
        [{ id: 'e1', host_id: 'h1', capacity: null, visibility: 'public' }],
        [], // no existing row
        // capacity null -> skips the going-count check
        [], // INSERT ... ON CONFLICT
        [], // UPDATE events attendee_count (no RETURNING)
        [{ attendee_count: 5 }], // SELECT attendee_count
      ]);
      createQueryRunner.mockReturnValue(runner);

      const res = await service.rsvp('u1', 'e1', { status: 'going' } as never);
      expect(res).toEqual({ eventId: 'e1', status: 'going', attendeeCount: 5 });
      expect(runner.commitTransaction).toHaveBeenCalled();
    });

    it('404s on a missing or blocked event before mutating attendance', async () => {
      const { runner, calls } = makeQueryRunner([[]]); // access+lock SELECT -> none
      createQueryRunner.mockReturnValue(runner);
      await expect(
        service.rsvp('u1', 'missing', { status: 'going' } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
      expectBilateralBlockPredicate(calls[0]!.sql, 'e.host_id');
      expect(calls[0]!.params).toEqual(['missing', 'u1']);
      expect(runner.rollbackTransaction).toHaveBeenCalled();
    });
  });

  describe('createPoll', () => {
    it('forbids a non-host', async () => {
      query.mockResolvedValueOnce([{ host_id: 'someone-else' }]); // assertHost lookup
      await expect(
        service.createPoll('u1', 'e1', { question: 'Q', options: ['a', 'b'] } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(realtime.emitEventPoll).not.toHaveBeenCalled();
    });

    it('creates the poll and broadcasts a myVote-free delta', async () => {
      query
        .mockResolvedValueOnce([{ host_id: 'h1' }]) // assertHost
        .mockResolvedValueOnce([{ id: 'p1', event_id: 'e1', question: 'Q', closed_at: null }]) // pollResult poll
        .mockResolvedValueOnce([ // pollResult options
          { id: 'o1', label: 'a', votes: 0 },
          { id: 'o2', label: 'b', votes: 0 },
        ])
        .mockResolvedValueOnce([]); // pollResult mine (host hasn't voted)
      const { runner } = makeQueryRunner([
        [{ id: 'p1' }], // INSERT event_polls RETURNING id
        [], // INSERT option a
        [], // INSERT option b
      ]);
      createQueryRunner.mockReturnValue(runner);

      const res = await service.createPoll('h1', 'e1', { question: 'Q', options: ['a', 'b'] } as never);
      expect(res.myVote).toBeNull();
      expect(realtime.emitEventPoll).toHaveBeenCalledTimes(1);
      const delta = realtime.emitEventPoll.mock.calls[0][0];
      expect(delta).toMatchObject({ id: 'p1', eventId: 'e1', totalVotes: 0 });
      expect(delta).not.toHaveProperty('myVote');
    });
  });

  describe('listPolls', () => {
    it('treats an inaccessible event as not found before listing poll ids', async () => {
      query.mockResolvedValueOnce([]);

      await expect(service.listPolls('viewer', 'e1')).rejects.toBeInstanceOf(NotFoundException);
      expect(query).toHaveBeenCalledTimes(1);
      expectBilateralBlockPredicate(String(query.mock.calls[0]![0]), 'e.host_id');
    });
  });

  describe('vote', () => {
    it('rejects an option from a different poll', async () => {
      query
        .mockResolvedValueOnce([{ closed_at: null }]) // accessible poll lookup
        .mockResolvedValueOnce([]); // option not found for this poll
      await expect(service.vote('u1', 'p1', 'bad-opt')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects voting on a closed poll', async () => {
      query.mockResolvedValueOnce([{ closed_at: new Date() }]);
      await expect(service.vote('u1', 'p1', 'o1')).rejects.toBeInstanceOf(ConflictException);
      expect(realtime.emitEventPoll).not.toHaveBeenCalled();
    });

    it('hides a poll whose event host is blocked', async () => {
      query.mockResolvedValueOnce([]);

      await expect(service.vote('u1', 'p1', 'o1')).rejects.toBeInstanceOf(NotFoundException);
      expect(query).toHaveBeenCalledTimes(1);
      expectBilateralBlockPredicate(String(query.mock.calls[0]![0]), 'e.host_id');
    });

    it('records the vote and broadcasts the updated tally', async () => {
      query
        .mockResolvedValueOnce([{ closed_at: null }]) // accessible poll lookup
        .mockResolvedValueOnce([{ id: 'o1' }]) // option belongs to poll
        .mockResolvedValueOnce([]) // INSERT vote ON CONFLICT
        .mockResolvedValueOnce([{ id: 'p1', event_id: 'e1', question: 'Q', closed_at: null }]) // pollResult poll
        .mockResolvedValueOnce([{ id: 'o1', label: 'a', votes: 1 }]) // pollResult options
        .mockResolvedValueOnce([{ option_id: 'o1' }]); // pollResult mine

      const res = await service.vote('u1', 'p1', 'o1');
      expect(res.myVote).toBe('o1');
      expect(realtime.emitEventPoll).toHaveBeenCalledTimes(1);
      expect(realtime.emitEventPoll.mock.calls[0][0]).not.toHaveProperty('myVote');
    });
  });

  describe('askQuestion', () => {
    it('hides an inaccessible event before inserting a question', async () => {
      query.mockResolvedValueOnce([]);

      await expect(service.askQuestion('u1', 'e1', { body: 'B' } as never))
        .rejects.toBeInstanceOf(NotFoundException);
      expect(query).toHaveBeenCalledTimes(1);
      expect(realtime.emitEventQuestion).not.toHaveBeenCalled();
    });

    it('inserts the question and broadcasts an upvotedByMe-free delta', async () => {
      query
        .mockResolvedValueOnce([{ id: 'e1' }]) // assertEventAccessible
        .mockResolvedValueOnce([{ // INSERT question RETURNING
          id: 'q1', event_id: 'e1', user_id: 'u1', body: 'B',
          upvotes: 0, answered: false, created_at: new Date(),
        }])
        .mockResolvedValueOnce([{ display_name: 'Alex' }]); // asker name

      const res = await service.askQuestion('u1', 'e1', { body: 'B' } as never);
      expect(res.upvotedByMe).toBe(false);
      expect(realtime.emitEventQuestion).toHaveBeenCalledTimes(1);
      const delta = realtime.emitEventQuestion.mock.calls[0][0];
      expect(delta).toMatchObject({ id: 'q1', eventId: 'e1', displayName: 'Alex' });
      expect(delta).not.toHaveProperty('upvotedByMe');
    });
  });

  describe('listQuestions', () => {
    it('filters questions authored by either side of a block', async () => {
      query
        .mockResolvedValueOnce([{ id: 'e1' }]) // assertEventAccessible
        .mockResolvedValueOnce([]);

      await service.listQuestions('viewer', 'e1');

      const [sql, params] = query.mock.calls[1]!;
      expectBilateralBlockPredicate(String(sql), 'q.user_id');
      expect(params).toEqual(['viewer', 'e1']);
    });
  });

  describe('upvoteQuestion', () => {
    it('rejects an inaccessible event/question author before inserting an upvote', async () => {
      const { runner, calls } = makeQueryRunner([[]]);
      createQueryRunner.mockReturnValue(runner);

      await expect(service.upvoteQuestion('u1', 'q1')).rejects.toBeInstanceOf(NotFoundException);
      expect(calls).toHaveLength(1);
      expectBilateralBlockPredicate(calls[0]!.sql, 'e.host_id');
      expectBilateralBlockPredicate(calls[0]!.sql, 'q.user_id');
      expect(runner.rollbackTransaction).toHaveBeenCalled();
    });

    it('increments only on a new (deduped) upvote and broadcasts the count', async () => {
      const { runner } = makeQueryRunner([
        [{ event_id: 'e1' }], // access gate
        [{ question_id: 'q1' }], // INSERT ... RETURNING (new row)
        [], // UPDATE event_questions upvotes (no RETURNING)
        [{ upvotes: 4, event_id: 'e1' }], // SELECT upvotes, event_id
      ]);
      createQueryRunner.mockReturnValue(runner);
      const res = await service.upvoteQuestion('u1', 'q1');
      expect(res).toEqual({ id: 'q1', upvotes: 4 });
      expect(realtime.emitEventQuestionUpvote).toHaveBeenCalledWith({
        eventId: 'e1',
        questionId: 'q1',
        upvotes: 4,
      });
    });

    it('is idempotent when the user already upvoted (no broadcast)', async () => {
      const { runner } = makeQueryRunner([
        [{ event_id: 'e1' }], // access gate
        [], // INSERT ON CONFLICT DO NOTHING -> no row
        [{ upvotes: 9, event_id: 'e1' }], // SELECT current upvotes
      ]);
      createQueryRunner.mockReturnValue(runner);
      const res = await service.upvoteQuestion('u1', 'q1');
      expect(res).toEqual({ id: 'q1', upvotes: 9 });
      expect(realtime.emitEventQuestionUpvote).not.toHaveBeenCalled();
    });
  });
  describe('post-persistence realtime failures', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => warn.mockRestore());

    function assertRedactedWarning(): void {
      expect(warn).toHaveBeenCalledWith('Event realtime broadcast failed after persistence');
      expect(JSON.stringify(warn.mock.calls)).not.toContain('private-error-detail');
    }

    it('returns a committed poll even when broadcast rejects', async () => {
      query
        .mockResolvedValueOnce([{ host_id: 'h1' }])
        .mockResolvedValueOnce([{ id: 'p1', event_id: 'e1', question: 'Q', closed_at: null }])
        .mockResolvedValueOnce([{ id: 'o1', label: 'a', votes: 0 }])
        .mockResolvedValueOnce([]);
      const { runner } = makeQueryRunner([[{ id: 'p1' }], [], []]);
      createQueryRunner.mockReturnValue(runner);
      realtime.emitEventPoll.mockRejectedValueOnce(new Error('private-error-detail'));
      await expect(service.createPoll('h1', 'e1', { question: 'Q', options: ['a', 'b'] } as never))
        .resolves.toMatchObject({ id: 'p1' });
      expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
      expect(runner.rollbackTransaction).not.toHaveBeenCalled();
      expect(runner.release).toHaveBeenCalledTimes(1);
      expect(realtime.emitEventPoll).toHaveBeenCalledTimes(1);
      expect(runner.release.mock.invocationCallOrder[0]).toBeLessThan(realtime.emitEventPoll.mock.invocationCallOrder[0]!);
      assertRedactedWarning();
    });

    it('does not attempt rollback if the poll read fails after commit', async () => {
      query.mockResolvedValueOnce([{ host_id: 'h1' }]).mockRejectedValueOnce(new Error('read failed'));
      const { runner } = makeQueryRunner([[{ id: 'p1' }], [], []]);
      createQueryRunner.mockReturnValue(runner);
      await expect(service.createPoll('h1', 'e1', { question: 'Q', options: ['a', 'b'] } as never))
        .rejects.toThrow('read failed');
      expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
      expect(runner.rollbackTransaction).not.toHaveBeenCalled();
      expect(runner.release).toHaveBeenCalledTimes(1);
      expect(realtime.emitEventPoll).not.toHaveBeenCalled();
    });

    it('returns the saved vote when broadcast rejects', async () => {
      query
        .mockResolvedValueOnce([{ closed_at: null }])
        .mockResolvedValueOnce([{ id: 'o1' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'p1', event_id: 'e1', question: 'Q', closed_at: null }])
        .mockResolvedValueOnce([{ id: 'o1', label: 'a', votes: 1 }])
        .mockResolvedValueOnce([{ option_id: 'o1' }]);
      realtime.emitEventPoll.mockRejectedValueOnce(new Error('private-error-detail'));
      await expect(service.vote('u1', 'p1', 'o1')).resolves.toMatchObject({ myVote: 'o1' });
      expect(realtime.emitEventPoll).toHaveBeenCalledTimes(1);
      assertRedactedWarning();
    });

    it('returns the saved question when broadcast rejects', async () => {
      query
        .mockResolvedValueOnce([{ id: 'e1' }])
        .mockResolvedValueOnce([{ id: 'q1', event_id: 'e1', user_id: 'u1', body: 'B',
          upvotes: 0, answered: false, created_at: new Date() }])
        .mockResolvedValueOnce([{ display_name: 'Alex' }]);
      realtime.emitEventQuestion.mockRejectedValueOnce(new Error('private-error-detail'));
      await expect(service.askQuestion('u1', 'e1', { body: 'B' } as never))
        .resolves.toMatchObject({ id: 'q1' });
      expect(realtime.emitEventQuestion).toHaveBeenCalledTimes(1);
      assertRedactedWarning();
    });

    it('returns the committed upvote when broadcast rejects without rollback', async () => {
      const { runner } = makeQueryRunner([
        [{ event_id: 'e1' }], [{ question_id: 'q1' }], [], [{ upvotes: 4, event_id: 'e1' }],
      ]);
      createQueryRunner.mockReturnValue(runner);
      realtime.emitEventQuestionUpvote.mockRejectedValueOnce(new Error('private-error-detail'));
      await expect(service.upvoteQuestion('u1', 'q1')).resolves.toEqual({ id: 'q1', upvotes: 4 });
      expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
      expect(runner.rollbackTransaction).not.toHaveBeenCalled();
      expect(runner.release).toHaveBeenCalledTimes(1);
      expect(realtime.emitEventQuestionUpvote).toHaveBeenCalledTimes(1);
      expect(runner.release.mock.invocationCallOrder[0]).toBeLessThan(realtime.emitEventQuestionUpvote.mock.invocationCallOrder[0]!);
      assertRedactedWarning();
    });
  });

});
