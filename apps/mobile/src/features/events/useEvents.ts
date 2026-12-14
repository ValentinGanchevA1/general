// apps/mobile/src/features/events/useEvents.ts
//
// Data layer for the P3.5 events surface. Wraps /events REST + live poll/Q&A.
// Read hooks expose error + report to Sentry (keep stale on failure).

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Sentry from '@sentry/react-native';

import type {
  CreateEventRequest,
  CreatePollRequest,
  CreateQuestionRequest,
  EventDetail,
  EventQuestion,
  EventSummary,
  LatLng,
  NearbyEventsRequest,
  PollResult,
  RsvpResponse,
  RsvpStatus,
  ShareEventJoinResponse,
} from '@g88/shared';
import { getJson, postJson, putJson } from '@/api/client';
import { useSocket } from '@/realtime/useSocket';
import { withNexaMutationFeedback } from '@/haptics/nexaInteractionFeedback';
import { applyQuestionUpvote, mergePoll, mergeQuestion } from './eventMerge';

// ─── Nearby ("events near you") ──────────────────────────────────────────────

interface UseNearbyEventsResult {
  events: EventSummary[];
  loading: boolean;
  error: unknown | null;
  refresh: () => void;
}

export function useNearbyEvents(location: LatLng | null): UseNearbyEventsResult {
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown | null>(null);

  const refresh = useCallback(() => {
    if (!location) return;
    void (async () => {
      setLoading(true);
      try {
        setEvents(
          await postJson<NearbyEventsRequest, EventSummary[]>('/events/nearby', { location }),
        );
        setError(null);
      } catch (err) {
        Sentry.captureException(err, { tags: { resource: 'events.nearby' } });
        setError(err);
      } finally {
        setLoading(false);
      }
    })();
  }, [location?.lat, location?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { events, loading, error, refresh };
}

// ─── Single event (detail + polls + Q&A) ─────────────────────────────────────

interface UseEventResult {
  event: EventDetail | null;
  polls: PollResult[];
  questions: EventQuestion[];
  loading: boolean;
  error: unknown | null;
  refresh: () => void;
  refreshPolls: () => void;
  refreshQuestions: () => void;
}

export function useEvent(eventId: string): UseEventResult {
  const [event, setEvent] = useState<EventDetail | null>(null);
  const [polls, setPolls] = useState<PollResult[]>([]);
  const [questions, setQuestions] = useState<EventQuestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown | null>(null);

  const detailRequest = useRef(0);
  const pollRequest = useRef(0);
  const questionRequest = useRef(0);
  const authorized = useRef(false);
  const mounted = useRef(false);

  const refreshPolls = useCallback(() => {
    if (!authorized.current) return;
    const request = ++pollRequest.current;
    void (async () => {
      try {
        const next = await getJson<PollResult[]>(`/events/${eventId}/polls`);
        if (request === pollRequest.current && authorized.current) setPolls(next);
      } catch (err) {
        if (request === pollRequest.current) {
          Sentry.captureException(err, { tags: { resource: 'events.polls' } });
        }
      }
    })();
  }, [eventId]);

  const refreshQuestions = useCallback(() => {
    if (!authorized.current) return;
    const request = ++questionRequest.current;
    void (async () => {
      try {
        const next = await getJson<EventQuestion[]>(`/events/${eventId}/questions`);
        if (request === questionRequest.current && authorized.current) setQuestions(next);
      } catch (err) {
        if (request === questionRequest.current) {
          Sentry.captureException(err, { tags: { resource: 'events.questions' } });
        }
      }
    })();
  }, [eventId]);

  const refresh = useCallback(() => {
    if (!mounted.current) return;
    const request = ++detailRequest.current;
    authorized.current = false;
    ++pollRequest.current;
    ++questionRequest.current;
    setPolls([]);
    setQuestions([]);
    setLoading(true);
    void (async () => {
      try {
        const next = await getJson<EventDetail>(`/events/${eventId}`);
        if (request !== detailRequest.current) return;
        authorized.current = true;
        setEvent(next);
        setError(null);
        refreshPolls();
        refreshQuestions();
      } catch (err) {
        if (request !== detailRequest.current) return;
        Sentry.captureException(err, { tags: { resource: 'events.detail' } });
        setError(err);
        // Never retain private data after an authoritative access denial.
        const status = err != null && typeof err === 'object' && 'statusCode' in err
          ? err.statusCode : null;
        if (status === 401 || status === 403 || status === 404) {
          setEvent(null);
          setPolls([]);
          setQuestions([]);
        }
      } finally {
        if (request === detailRequest.current) setLoading(false);
      }
    })();
  }, [eventId, refreshPolls, refreshQuestions]);

  // Invalidate the current request generations, not the values captured at
  // effect setup. These refs are counters, not React-managed node refs.
  const invalidateRequests = useCallback(() => {
    mounted.current = false;
    authorized.current = false;
    ++detailRequest.current;
    ++pollRequest.current;
    ++questionRequest.current;
  }, []);

  useEffect(() => {
    mounted.current = true;
    refresh();
    return invalidateRequests;
  }, [refresh, invalidateRequests]);

  // Live deltas: join the event room and fold poll/Q&A broadcasts into local
  // state so every viewer sees votes, new questions, and upvotes without a
  // refetch. The payloads are viewer-agnostic — eventMerge preserves this
  // client's own myVote / upvotedByMe (see eventMerge.ts).
  const { connected, on, joinEvent, leaveEvent } = useSocket();
  const canJoinEvent = event != null && error == null;
  useEffect(() => {
    if (!connected || !canJoinEvent) return;
    let active = true;
    void joinEvent(eventId);

    const offPoll = on('event:poll', (d) => {
      if (active && authorized.current && d.eventId === eventId) setPolls((prev) => mergePoll(prev, d));
    });
    const offQuestion = on('event:question', (d) => {
      if (active && authorized.current && d.eventId === eventId) setQuestions((prev) => mergeQuestion(prev, d));
    });
    const offUpvote = on('event:question:upvote', (d) => {
      if (active && authorized.current && d.eventId === eventId) setQuestions((prev) => applyQuestionUpvote(prev, d));
    });

    return () => {
      active = false;
      offPoll();
      offQuestion();
      offUpvote();
      void leaveEvent(eventId);
    };
  }, [connected, canJoinEvent, eventId, on, joinEvent, leaveEvent]);

  return { event, polls, questions, loading, error, refresh, refreshPolls, refreshQuestions };
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export function createEvent(req: CreateEventRequest): Promise<EventSummary> {
  return postJson<CreateEventRequest, EventSummary>('/events', req);
}

/**
 * RSVP is a direct commitment, so feedback fires only after the server accepts
 * the new state. Both map-sheet and full-detail RSVP entry points share this.
 */
export function rsvpToEvent(eventId: string, status: RsvpStatus): Promise<RsvpResponse> {
  return withNexaMutationFeedback(
    () => putJson<{ status: RsvpStatus }, RsvpResponse>(`/events/${eventId}/rsvp`, { status }),
    'commit',
  );
}

/** Explicit opt-in: RSVP alone never publishes attendance into Pulse. */
export function shareEventJoinToPulse(eventId: string): Promise<ShareEventJoinResponse> {
  return withNexaMutationFeedback(
    () => postJson<Record<string, never>, ShareEventJoinResponse>(
      `/events/${eventId}/share-join`,
      {},
    ),
    'commit',
  );
}

export function createPoll(eventId: string, req: CreatePollRequest): Promise<PollResult> {
  return postJson<CreatePollRequest, PollResult>(`/events/${eventId}/polls`, req);
}

export function votePoll(pollId: string, optionId: string): Promise<PollResult> {
  return putJson<{ optionId: string }, PollResult>(`/events/polls/${pollId}/vote`, { optionId });
}

export function askQuestion(eventId: string, req: CreateQuestionRequest): Promise<EventQuestion> {
  return postJson<CreateQuestionRequest, EventQuestion>(`/events/${eventId}/questions`, req);
}

export function upvoteQuestion(questionId: string): Promise<{ id: string; upvotes: number }> {
  return putJson<Record<string, never>, { id: string; upvotes: number }>(
    `/events/questions/${questionId}/upvote`,
    {},
  );
}
