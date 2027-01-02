// apps/mobile/src/screens/EventDetailScreen.tsx
//
// P3.5 event detail: RSVP + attendee list + live polls + Q&A.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { EventReviewsSection } from '@/features/events/EventReviewsSection';
import { PORTAL_EVENT_PREVIEW_ENABLED } from '@/features/portals/portalPreview';
import { PortalEntryBanner } from '@/features/portals/PortalEntryBanner';
import {
  canSubmitPortalRsvp,
  canSharePortalJoin,
  resolvePortalDetailState,
  resolvePortalLoadPresentation,
  resolvePortalRsvpFailure,
} from '@/features/portals/portalDetailState';
import { ScreenHeader } from '@/components/ScreenHeader';
import { EmptyState } from '@/components/EmptyState';
import { useAppTheme, type ThemeColors } from '@/theme';
import { EVENT_LIMITS, RSVP_STATUSES, type EventDetail, type PollResult, type RsvpStatus } from '@g88/shared';
import type { EventsStackParamList } from '@/navigation/stacks';
import { useAppSelector } from '@/hooks/redux';
import {
  askQuestion,
  createPoll,
  rsvpToEvent,
  shareEventJoinToPulse,
  upvoteQuestion,
  useEvent,
  votePoll,
} from '@/features/events/useEvents';
import { formatEventWhen } from '@/features/events/eventFormat';
import { openRootScreen, openViaRef } from '@/navigation/openRootScreen';
import {
  resolveNexaRetryActionLabel,
  resolveNexaRsvpActionLabel,
} from '@/product/nexaActionLanguage';
import { extractMessage } from '@/utils/extractMessage';

type R = RouteProp<EventsStackParamList, 'EventDetail'>;
type Styles = ReturnType<typeof createStyles>;

const RSVP_META: Record<RsvpStatus, { icon: string }> = {
  going: { icon: 'check-circle' },
  maybe: { icon: 'help-circle' },
  declined: { icon: 'close-circle' },
};

function useEventDetailTheme(): { colors: ThemeColors; styles: Styles } {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return { colors, styles };
}

export function EventDetailScreen(): React.JSX.Element {
  const route = useRoute<R>();
  const { eventId } = route.params;
  const portalEntry = PORTAL_EVENT_PREVIEW_ENABLED && route.params.entry === 'portal';
  const myId = useAppSelector((s) => s.auth.user?.id);
  // A reused route must not inherit details, mutation errors, or consent
  // from a previous event or authenticated account.
  return <EventDetailContent key={JSON.stringify([eventId, myId, portalEntry])}
    eventId={eventId} myId={myId} portalEntry={portalEntry} />;
}

type EventDetailProps = Readonly<{
  eventId: string;
  myId: string | undefined;
  portalEntry: boolean;
}>;
type EventPresentationProps = Readonly<{ colors: ThemeColors; styles: Styles }>;
type EventLoad = ReturnType<typeof useEvent>;
type PortalState = ReturnType<typeof resolvePortalDetailState> | null;
type DetailNavigation = NativeStackNavigationProp<EventsStackParamList>;

function applyPortalMutationFailure(
  error: unknown,
  onAccessLost: (statusCode: number) => void,
  onRecoverableFailure: (failure: ReturnType<typeof resolvePortalRsvpFailure>) => void,
): void {
  const failure = resolvePortalRsvpFailure(error);
  if (failure.accessLost) {
    // Hide cached event metadata immediately when mutation authorization is lost.
    onAccessLost(failure.statusCode ?? 404);
    return;
  }
  onRecoverableFailure(failure);
}

function EventDetailContent({ eventId, myId, portalEntry }: EventDetailProps): React.JSX.Element {
  const { colors, styles } = useEventDetailTheme();
  const navigation = useNavigation<NativeStackNavigationProp<EventsStackParamList>>();
  const { event, polls, questions, loading, error, refresh, refreshPolls, refreshQuestions } = useEvent(eventId);
  const [portalAsOf, setPortalAsOf] = useState(Date.now);
  const [rsvpBusy, setRsvpBusy] = useState(false);
  const [rsvpError, setRsvpError] = useState<string | null>(null);
  const [portalAccessFailureCode, setPortalAccessFailureCode] = useState<number | null>(null);
  const [pulseShareBusy, setPulseShareBusy] = useState(false);
  const [pulseShared, setPulseShared] = useState(false);
  const [pulseShareError, setPulseShareError] = useState<string | null>(null);

  const refreshPortal = useCallback((): void => {
    setPortalAsOf(Date.now());
    setRsvpError(null);
    refresh();
  }, [refresh]);

  const startsAt = event?.startsAt;
  const endsAt = event?.endsAt;

  // A Portal left open across an event's start or end must update status
  // without requiring the user to pull to refresh or attempting a mutation.
  // A single bounded timer is active per Portal; no persistent animation.
  useEffect(() => {
    if (!portalEntry || startsAt == null || error != null) return;
    const now = Date.now();
    const boundaries = [
      Date.parse(startsAt),
      endsAt == null ? Number.NaN : Date.parse(endsAt),
    ].filter((timestamp) => Number.isFinite(timestamp) && timestamp > now);
    const nearest = boundaries.length === 0 ? null : Math.min(...boundaries);
    if (nearest === null) return;
    const delay = Math.min(Math.max(nearest - now + 100, 1), 24 * 60 * 60 * 1000);
    const timer = setTimeout(() => setPortalAsOf(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [portalEntry, startsAt, endsAt, error, portalAsOf]);

  // On foreground restore, revalidate event visibility and blocks as well as
  // updating its clock. Never assume old event metadata is still authorized.
  useEffect(() => {
    if (!portalEntry) return;
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') refreshPortal();
    });
    return () => subscription.remove();
  }, [portalEntry, refreshPortal]);

  const onRsvp = useCallback(async (status: RsvpStatus) => {
    if (rsvpBusy) return;
    if (portalEntry && (loading || event == null || error != null || portalAccessFailureCode != null || !canSubmitPortalRsvp(event, status, Date.now()))) {
      setRsvpError('RSVP unavailable. Refresh to check the latest event details.');
      return;
    }
    setRsvpError(null);
    setRsvpBusy(true);
    try {
      await rsvpToEvent(eventId, status);
      if (status !== 'going') setPulseShared(false);
      if (portalEntry) refreshPortal();
      else refresh();
    } catch (err) {
      if (portalEntry) {
        applyPortalMutationFailure(err, setPortalAccessFailureCode, (failure) => {
          setRsvpError(failure.message);
          if (failure.requiresRefresh) {
            setPortalAsOf(Date.now());
            refresh();
          }
        });
      }
    } finally {
      setRsvpBusy(false);
    }
  }, [rsvpBusy, portalEntry, loading, event, error, portalAccessFailureCode, eventId, refresh, refreshPortal]);

  const onShareToPulse = useCallback(async (): Promise<void> => {
    if (pulseShareBusy || pulseShared) return;
    if (portalEntry && (loading || error != null || portalAccessFailureCode != null || event == null || !canSharePortalJoin(event, Date.now()))) return;
    setPulseShareBusy(true);
    setPulseShareError(null);
    try {
      await shareEventJoinToPulse(eventId);
      setPulseShared(true);
    } catch (err) {
      if (portalEntry) {
        applyPortalMutationFailure(err, setPortalAccessFailureCode, () => {
          setPulseShareError('Could not confirm sharing to Pulse. Check your connection and refresh.');
          refresh();
        });
      } else setPulseShareError(extractMessage(err, 'Could not share this RSVP to Pulse.'));
    } finally {
      setPulseShareBusy(false);
    }
  }, [eventId, pulseShareBusy, pulseShared, portalEntry, loading, error, portalAccessFailureCode, event, refresh]);

  // Portal access must fail closed. If a detail refresh denies access or
  // cannot revalidate it, never keep rendering previously cached event data.
  if (!event || (portalEntry && (loading || error != null || portalAccessFailureCode != null))) {
    return <EventDetailUnavailable
      colors={colors} styles={styles} event={event} error={error} loading={loading}
      portalEntry={portalEntry} portalAccessFailureCode={portalAccessFailureCode}
      refresh={refresh} refreshPortal={refreshPortal}
    />;
  }

  const portalState = portalEntry ? resolvePortalDetailState(event, portalAsOf) : null;
  const isHost = event.hostId === myId;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={portalEntry ? refreshPortal : refresh} tintColor={colors.primary} colors={[colors.primary]} progressBackgroundColor={colors.surfaceRaised} />}
    >
      <ScreenHeader title={portalEntry ? 'Portal' : 'Event'} />
      <EventOverview colors={colors} styles={styles} event={event} portalState={portalState} navigation={navigation} />
      <EventRsvpSection
        colors={colors} styles={styles} event={event} portalState={portalState}
        portalEntry={portalEntry} portalAsOf={portalAsOf} loading={loading} error={error}
        rsvpBusy={rsvpBusy} rsvpError={rsvpError} onRsvp={onRsvp}
      />
      <EventPulseShareSection
        colors={colors} styles={styles} event={event} portalEntry={portalEntry}
        portalAsOf={portalAsOf} pulseShareBusy={pulseShareBusy} pulseShared={pulseShared}
        pulseShareError={pulseShareError} onShareToPulse={onShareToPulse}
      />
      <EventAttendeesSection colors={colors} styles={styles} event={event} navigation={navigation} />

      <EventReviewsSection key={eventId} event={event} isHost={isHost} onEnded={refresh} />

      <PollsSection polls={polls} isHost={isHost} eventId={eventId} onChanged={refreshPolls} />
      <QuestionsSection eventId={eventId} questions={questions} onChanged={refreshQuestions} />
    </ScrollView>
  );
}

type EventUnavailableProps = EventPresentationProps & Readonly<{
  event: EventLoad['event'];
  error: EventLoad['error'];
  loading: boolean;
  portalEntry: boolean;
  portalAccessFailureCode: number | null;
  refresh: () => void;
  refreshPortal: () => void;
}>;

function renderEventLoadBody({
  colors, event, error, loading, portalEntry, portalAccessFailureCode, refresh, refreshPortal,
}: EventUnavailableProps): React.JSX.Element {
  if (portalAccessFailureCode == null && (loading || (portalEntry && !event && error == null))) {
    return <ActivityIndicator color={colors.primary} />;
  }
  if (portalEntry) {
    const unavailable = resolvePortalLoadPresentation(
      portalAccessFailureCode == null ? error : { statusCode: portalAccessFailureCode },
    );
    return <EmptyState
      variant="plain"
      icon="shield-alert-outline"
      title={unavailable.title}
      body={unavailable.body}
      {...(unavailable.canRetry
        ? { actionLabel: resolveNexaRetryActionLabel('event'), onAction: refreshPortal }
        : {})}
    />;
  }
  if (error != null) {
    return <EmptyState variant="plain" icon="alert-circle-outline" title="Couldn't load event" body="Check your connection and try again." actionLabel={resolveNexaRetryActionLabel('event')} onAction={refresh} />;
  }
  return <EmptyState variant="plain" icon="calendar-remove" title="Event not found" body="This event may have been removed or the link is invalid." />;
}

function EventDetailUnavailable(props: EventUnavailableProps): React.JSX.Element {
  const { styles, portalEntry } = props;
  return (
    <View style={styles.container}>
      <ScreenHeader title={portalEntry ? 'Portal' : 'Event'} />
      <View style={[styles.container, styles.center]}>
        {renderEventLoadBody(props)}
      </View>
    </View>
  );
}

type EventOverviewProps = EventPresentationProps & Readonly<{
  event: EventDetail;
  portalState: PortalState;
  navigation: DetailNavigation;
}>;

function EventOverview({ colors, styles, event, portalState, navigation }: EventOverviewProps): React.JSX.Element {
  return (
    <>
      {event.coverUrl ? <Image source={{ uri: event.coverUrl }} style={styles.cover} /> : (
        <View style={[styles.cover, styles.coverPlaceholder]}><Icon name="calendar-star" size={40} color={colors.primary} /></View>
      )}
      <Text style={styles.title}>{event.title}</Text>
      {portalState != null ? (
        <PortalEntryBanner state={portalState} currentRsvp={event.myRsvp} />
      ) : null}
      <View style={styles.metaRow}><Icon name="clock-outline" size={16} color={colors.primary} /><Text style={styles.metaText}>{formatEventWhen(event.startsAt, event.endsAt)}</Text></View>
      <View style={styles.metaRow}><Icon name="account-group" size={16} color={colors.primary} /><Text style={styles.metaText}>{event.attendeeCount} going{event.capacity != null ? ` · ${event.capacity} cap` : ''}</Text></View>
      <TouchableOpacity style={styles.metaRow} onPress={() => openRootScreen(navigation, 'UserProfile', { userId: event.hostId })} activeOpacity={0.7}>
        <Icon name="account" size={16} color={colors.textMuted} /><Text style={styles.metaSubtle}>Hosted by {event.hostDisplayName}</Text><Icon name="chevron-right" size={18} color={colors.textFaint} />
      </TouchableOpacity>
      {event.description ? <Text style={styles.description}>{event.description}</Text> : null}
    </>
  );
}

type EventRsvpProps = EventPresentationProps & Readonly<{
  event: EventDetail;
  portalState: PortalState;
  portalEntry: boolean;
  portalAsOf: number;
  loading: boolean;
  error: EventLoad['error'];
  rsvpBusy: boolean;
  rsvpError: string | null;
  onRsvp: (status: RsvpStatus) => Promise<void>;
}>;

function EventRsvpSection({
  colors, styles, event, portalState, portalEntry, portalAsOf, loading, error, rsvpBusy, rsvpError, onRsvp,
}: EventRsvpProps): React.JSX.Element {
  const full = event.capacity != null && event.attendeeCount >= event.capacity;
  return (
    <>
      <Text style={styles.sectionTitle}>Your RSVP</Text>
      <View style={styles.rsvpRow}>
        {RSVP_STATUSES.map((status) => {
          const active = event.myRsvp === status;
          const disabled = rsvpBusy
            || (status === 'going' && full && !active)
            || (portalState != null && (
              loading || error != null || !canSubmitPortalRsvp(event, status, portalAsOf)
            ));
          const meta = RSVP_META[status];
          const label = resolveNexaRsvpActionLabel(status, active);
          return (
            <TouchableOpacity
              key={status}
              style={[styles.rsvpBtn, active && styles.rsvpBtnActive, disabled && styles.rsvpBtnDisabled]}
              disabled={disabled}
              onPress={() => void onRsvp(status)}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected: active, disabled }}
              testID={`event-rsvp-${status}`}
            >
              <Icon name={meta.icon} size={18} color={active ? colors.onPrimary : colors.textSecondary} />
              <Text style={[styles.rsvpText, active && styles.rsvpTextActive]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {portalEntry && rsvpError != null ? (
        <Text style={styles.portalRsvpError} accessibilityRole="alert" testID="portal-rsvp-error">{rsvpError}</Text>
      ) : null}
      {full && event.myRsvp !== 'going' && portalState?.status !== 'ended'
        ? <Text style={styles.fullNote}>This event is at capacity.</Text>
        : null}
    </>
  );
}

type EventPulseShareProps = EventPresentationProps & Readonly<{
  event: EventDetail;
  portalEntry: boolean;
  portalAsOf: number;
  pulseShareBusy: boolean;
  pulseShared: boolean;
  pulseShareError: string | null;
  onShareToPulse: () => Promise<void>;
}>;

function EventPulseShareSection({
  colors, styles, event, portalEntry, portalAsOf, pulseShareBusy, pulseShared, pulseShareError, onShareToPulse,
}: EventPulseShareProps): React.JSX.Element | null {
  const visible = portalEntry
    ? canSharePortalJoin(event, portalAsOf)
    : event.visibility === 'public' && event.myRsvp === 'going';
  if (!visible) return null;
  const shareIcon = pulseShared ? 'check' : 'broadcast';
  const shareLabel = pulseShared ? 'Shared to Pulse' : 'Share to Pulse';
  return (
    <View style={styles.pulseShareCard}>
      <View style={styles.pulseShareHeader}>
        <Icon name="pulse" size={20} color={colors.primary} />
        <Text style={styles.pulseShareTitle}>Share to Pulse</Text>
      </View>
      <Text style={styles.pulseShareBody}>
        Post “You joined {event.title}” to nearby Pulse. RSVP alone never publishes this.
      </Text>
      <TouchableOpacity
        style={[
          styles.pulseShareBtn,
          (pulseShareBusy || pulseShared) && styles.pulseShareBtnDisabled,
        ]}
        disabled={pulseShareBusy || pulseShared}
        onPress={() => void onShareToPulse()}
        accessibilityRole="button"
        accessibilityLabel={pulseShared ? 'Shared to Pulse' : 'Share event RSVP to Pulse'}
        accessibilityState={{ disabled: pulseShareBusy || pulseShared }}
      >
        {pulseShareBusy ? (
          <ActivityIndicator size="small" color={colors.onPrimary} />
        ) : (
          <>
            <Icon name={shareIcon} size={17} color={colors.onPrimary} />
            <Text style={styles.pulseShareBtnText}>{shareLabel}</Text>
          </>
        )}
      </TouchableOpacity>
      {pulseShareError ? <Text style={styles.pulseShareError}>{pulseShareError}</Text> : null}
    </View>
  );
}

type EventAttendeesProps = EventPresentationProps & Readonly<{
  event: EventDetail;
  navigation: DetailNavigation;
}>;

function EventAttendeesSection({ colors, styles, event, navigation }: EventAttendeesProps): React.JSX.Element | null {
  if (event.attendees.length === 0) return null;
  return (
    <>
        <Text style={styles.sectionTitle}>Going ({event.attendeeCount})</Text>
        {event.attendees.map((a) => (
          <TouchableOpacity key={a.userId} style={styles.attendeeRow} activeOpacity={0.7} onPress={() => openRootScreen(navigation, 'UserProfile', { userId: a.userId })}>
            {a.avatarUrl ? <Image source={{ uri: a.avatarUrl }} style={styles.attendeeAvatar} /> : (
              <View style={[styles.attendeeAvatar, styles.attendeeAvatarPlaceholder]}><Text style={styles.attendeeInitial}>{a.displayName[0]?.toUpperCase() ?? '?'}</Text></View>
            )}
            <Text style={styles.attendeeName}>{a.displayName}</Text><Icon name="chevron-right" size={20} color={colors.textFaint} style={{ marginLeft: 'auto' }} />
          </TouchableOpacity>
        ))}
    </>
  );
}

function PollsSection({ polls, isHost, eventId, onChanged }: { polls: PollResult[]; isHost: boolean; eventId: string; onChanged: () => void }): React.JSX.Element {
  const { colors, styles } = useEventDetailTheme();
  const [composing, setComposing] = useState(false);
  const onVote = useCallback(async (pollId: string, optionId: string) => {
    try { await votePoll(pollId, optionId); onChanged(); } catch { /* keep current tally */ }
  }, [onChanged]);
  return (
    <View>
      <View style={styles.sectionHeaderRow}>
        <Text style={styles.sectionTitle}>Polls</Text>
        {isHost ? <TouchableOpacity onPress={() => setComposing((v) => !v)} hitSlop={8}><Icon name={composing ? 'close-circle' : 'plus-circle'} size={22} color={colors.primary} /></TouchableOpacity> : null}
      </View>
      {composing ? <PollComposer eventId={eventId} onCreated={() => { setComposing(false); onChanged(); }} /> : null}
      {polls.length === 0 && !composing ? <Text style={styles.emptyHint}>No polls yet.</Text> : polls.map((poll) => (
        <View key={poll.id} style={styles.card}>
          <Text style={styles.pollQuestion}>{poll.question}</Text>
          {poll.options.map((opt) => {
            const pct = poll.totalVotes > 0 ? Math.round((opt.votes / poll.totalVotes) * 100) : 0;
            const mine = poll.myVote === opt.id;
            return (
              <TouchableOpacity key={opt.id} style={styles.pollOption} disabled={!!poll.closedAt} onPress={() => void onVote(poll.id, opt.id)}>
                <View style={[styles.pollOptionFill, { width: `${pct}%` }, mine && styles.pollOptionFillMine]} />
                <View style={styles.pollOptionContent}><Text style={styles.pollOptionLabel}>{mine ? '● ' : ''}{opt.label}</Text><Text style={styles.pollOptionPct}>{pct}%</Text></View>
              </TouchableOpacity>
            );
          })}
          <Text style={styles.pollTotal}>{poll.totalVotes} vote{poll.totalVotes === 1 ? '' : 's'}{poll.closedAt ? ' · closed' : ''}</Text>
        </View>
      ))}
    </View>
  );
}

function PollComposer({ eventId, onCreated }: { eventId: string; onCreated: () => void }): React.JSX.Element {
  const { colors, styles } = useEventDetailTheme();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [submitting, setSubmitting] = useState(false);
  const setOption = (i: number, val: string) => setOptions((prev) => prev.map((o, idx) => (idx === i ? val : o)));
  const addOption = () => setOptions((prev) => (prev.length < EVENT_LIMITS.pollOptionsMax ? [...prev, ''] : prev));
  const removeOption = (i: number) => setOptions((prev) => (prev.length > EVENT_LIMITS.pollOptionsMin ? prev.filter((_, idx) => idx !== i) : prev));
  const filled = options.map((o) => o.trim()).filter(Boolean);
  const canSubmit = question.trim().length > 0 && filled.length >= EVENT_LIMITS.pollOptionsMin && !submitting;
  const onSubmit = useCallback(async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try { await createPoll(eventId, { question: question.trim(), options: filled }); onCreated(); } catch { /* keep form for retry */ } finally { setSubmitting(false); }
  }, [canSubmit, eventId, question, filled, onCreated]);
  return (
    <View style={styles.card}>
      <TextInput style={styles.composerInput} placeholder="Poll question" placeholderTextColor={colors.textFaint} value={question} onChangeText={setQuestion} maxLength={EVENT_LIMITS.pollQuestionMax} />
      {options.map((opt, i) => <View key={i} style={styles.composerOptionRow}>
        <TextInput style={[styles.composerInput, { flex: 1 }]} placeholder={`Option ${i + 1}`} placeholderTextColor={colors.textFaint} value={opt} onChangeText={(v) => setOption(i, v)} maxLength={EVENT_LIMITS.pollOptionMax} />
        {options.length > EVENT_LIMITS.pollOptionsMin ? <TouchableOpacity onPress={() => removeOption(i)} hitSlop={8}><Icon name="minus-circle-outline" size={22} color={colors.textMuted} /></TouchableOpacity> : null}
      </View>)}
      {options.length < EVENT_LIMITS.pollOptionsMax ? <TouchableOpacity style={styles.composerAdd} onPress={addOption}><Icon name="plus" size={16} color={colors.primary} /><Text style={styles.composerAddText}>Add option</Text></TouchableOpacity> : null}
      <TouchableOpacity style={[styles.composerSubmit, !canSubmit && styles.askBtnDisabled]} disabled={!canSubmit} onPress={() => void onSubmit()}>
        {submitting ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Text style={styles.composerSubmitText}>Create poll</Text>}
      </TouchableOpacity>
    </View>
  );
}

function QuestionsSection({ eventId, questions, onChanged }: { eventId: string; questions: ReturnType<typeof useEvent>['questions']; onChanged: () => void }): React.JSX.Element {
  const { colors, styles } = useEventDetailTheme();
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const onAsk = useCallback(async () => {
    const trimmed = body.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try { await askQuestion(eventId, { body: trimmed }); setBody(''); onChanged(); } catch { /* keep text for retry */ } finally { setSubmitting(false); }
  }, [body, submitting, eventId, onChanged]);
  const onUpvote = useCallback(async (questionId: string) => {
    try { await upvoteQuestion(questionId); onChanged(); } catch { /* keep current count */ }
  }, [onChanged]);
  return (
    <View>
      <Text style={styles.sectionTitle}>{'Q&A'}</Text>
      <View style={styles.askRow}>
        <TextInput style={styles.askInput} placeholder="Ask the host a question…" placeholderTextColor={colors.textFaint} value={body} onChangeText={setBody} multiline />
        <TouchableOpacity style={[styles.askBtn, (!body.trim() || submitting) && styles.askBtnDisabled]} disabled={!body.trim() || submitting} onPress={() => void onAsk()}>
          {submitting ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Icon name="send" size={18} color={colors.onPrimary} />}
        </TouchableOpacity>
      </View>
      {questions.length === 0 ? <Text style={styles.emptyHint}>No questions yet — be the first to ask.</Text> : questions.map((q) => (
        <View key={q.id} style={styles.questionRow}>
          <TouchableOpacity style={[styles.upvoteBtn, q.upvotedByMe && styles.upvoteBtnActive]} onPress={() => void onUpvote(q.id)}>
            <Icon name="arrow-up-bold" size={16} color={q.upvotedByMe ? colors.onPrimary : colors.primary} />
            <Text style={[styles.upvoteCount, q.upvotedByMe && styles.upvoteCountActive]}>{q.upvotes}</Text>
          </TouchableOpacity>
          <View style={styles.questionBody}>
            <Text style={styles.questionText}>{q.body}</Text>
            <TouchableOpacity onPress={() => openViaRef('UserProfile', { userId: q.userId })} hitSlop={6}><Text style={styles.questionMeta}>{q.displayName}{q.answered ? ' · answered' : ''}</Text></TouchableOpacity>
          </View>
        </View>
      ))}
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    content: { paddingBottom: 48 },
    center: { alignItems: 'center', justifyContent: 'center' },
    cover: { width: '100%', height: 180, backgroundColor: colors.surface },
    coverPlaceholder: { alignItems: 'center', justifyContent: 'center' },
    title: { color: colors.textPrimary, fontSize: 22, fontWeight: '800', paddingHorizontal: 20, marginTop: 16 },
    metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, marginTop: 8 },
    metaText: { color: colors.textSecondary, fontSize: 14 },
    metaSubtle: { color: colors.textMuted, fontSize: 13 },
    description: { color: colors.textSecondary, fontSize: 15, lineHeight: 22, paddingHorizontal: 20, marginTop: 16 },
    sectionTitle: { color: colors.textPrimary, fontSize: 16, fontWeight: '700', paddingHorizontal: 20, marginTop: 28, marginBottom: 10 },
    sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 18 },
    emptyHint: { color: colors.textFaint, fontSize: 14, paddingHorizontal: 20 },
    rsvpRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 20 },
    rsvpBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 12, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    rsvpBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    rsvpBtnDisabled: { opacity: 0.4 },
    rsvpText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
    rsvpTextActive: { color: colors.onPrimary },
    fullNote: { color: colors.warning, fontSize: 13, paddingHorizontal: 20, marginTop: 8 },
    portalRsvpError: { color: colors.danger, fontSize: 13, lineHeight: 19, paddingHorizontal: 20, marginTop: 10 },
    pulseShareCard: { marginHorizontal: 20, marginTop: 14, padding: 14, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    pulseShareHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    pulseShareTitle: { color: colors.textPrimary, fontSize: 15, fontWeight: '700' },
    pulseShareBody: { color: colors.textMuted, fontSize: 13, lineHeight: 19, marginTop: 7, marginBottom: 12 },
    pulseShareBtn: { minHeight: 42, borderRadius: 11, backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 14 },
    pulseShareBtnDisabled: { opacity: 0.65 },
    pulseShareBtnText: { color: colors.onPrimary, fontSize: 14, fontWeight: '700' },
    pulseShareError: { color: colors.danger, fontSize: 12, marginTop: 8 },
    attendeeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, marginBottom: 10 },
    attendeeAvatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surface },
    attendeeAvatarPlaceholder: { alignItems: 'center', justifyContent: 'center' },
    attendeeInitial: { color: colors.primary, fontSize: 15, fontWeight: '700' },
    attendeeName: { color: colors.textSecondary, fontSize: 15 },
    card: { marginHorizontal: 20, marginBottom: 12, padding: 16, backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border },
    pollQuestion: { color: colors.textPrimary, fontSize: 15, fontWeight: '700', marginBottom: 12 },
    pollOption: { height: 40, borderRadius: 10, backgroundColor: colors.surfaceAlt, marginBottom: 8, overflow: 'hidden', justifyContent: 'center' },
    pollOptionFill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: colors.primarySoft },
    pollOptionFillMine: { backgroundColor: colors.primaryMutedBg },
    pollOptionContent: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, zIndex: 1 },
    pollOptionLabel: { color: colors.textSecondary, fontSize: 14 },
    pollOptionPct: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
    pollTotal: { color: colors.textFaint, fontSize: 12, marginTop: 4 },
    composerInput: { backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: colors.textPrimary, fontSize: 15, marginBottom: 10 },
    composerOptionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    composerAdd: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12 },
    composerAddText: { color: colors.primary, fontWeight: '600', fontSize: 14 },
    composerSubmit: { backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
    composerSubmitText: { color: colors.onPrimary, fontWeight: '700', fontSize: 15 },
    askRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 20, marginBottom: 12 },
    askInput: { flex: 1, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: colors.textPrimary, fontSize: 15, minHeight: 44 },
    askBtn: { width: 44, height: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    askBtnDisabled: { opacity: 0.4 },
    questionRow: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, marginBottom: 12 },
    upvoteBtn: { width: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingVertical: 8 },
    upvoteBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    upvoteCount: { color: colors.primary, fontSize: 12, fontWeight: '700', marginTop: 2 },
    upvoteCountActive: { color: colors.onPrimary },
    questionBody: { flex: 1 },
    questionText: { color: colors.textSecondary, fontSize: 15, lineHeight: 21 },
    questionMeta: { color: colors.textFaint, fontSize: 12, marginTop: 4 },
  });
}
