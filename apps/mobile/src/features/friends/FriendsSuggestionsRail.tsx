import { useLanguage } from '@/i18n/useLanguage';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import * as Sentry from '@sentry/react-native';

import type { ApiError, SuggestionCard } from '@g88/shared';

import { getJson, postJson } from '@/api/client';
import { Avatar } from '@/components/Avatar';
import { MutualPreviewStack } from '@/features/friends/MutualPreviewStack';
import { fontSize, radius, spacing, useAppTheme, type ThemeColors } from '@/theme';
import { focusUserOnMap } from '@/navigation/focusUserOnMap';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '@/navigation/AppNavigator';
import { appAlert } from '@/ui/appAlert';
import { track } from '@/lib/analytics';
import { extractMessage } from '@/utils/extractMessage';

function shortReason(item: SuggestionCard): string {
  const n = item.mutualFriendsCount ?? 0;
  switch (item.reason) {
    case 'mutual_friends':
      return n <= 0 ? 'Mutual' : n === 1 ? '1 mutual' : `${n} mutual`;
    case 'recent_wave':
      return 'Recent wave';
    case 'recent_chat':
      return 'Recent chat';
    case 'nearby':
      return 'Nearby';
    case 'shared_interests': {
      const c = item.sharedInterestsCount ?? 0;
      return c > 0 ? `${c} shared` : 'Shared interests';
    }
    default:
      return 'Suggested';
  }
}

function isApiError(e: unknown): e is ApiError {
  return (
    typeof e === 'object' &&
    e !== null &&
    'code' in e &&
    typeof (e as { code: unknown }).code === 'string'
  );
}

interface Props {
  onSeeAll: () => void;
  onOpenProfile: (userId: string) => void;
  /** Hide rail when empty after load (default true). */
  hideWhenEmpty?: boolean;
}

/**
 * Compact horizontal "People you may know" strip for Friends list header.
 * Density: mutual avatar stack when API returns mutualPreview; dismiss + Add.
 */
export function FriendsSuggestionsRail({
  onSeeAll,
  onOpenProfile,
  hideWhenEmpty = true,
}: Props): React.JSX.Element | null {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [items, setItems] = useState<SuggestionCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getJson<SuggestionCard[]>('/friends/suggestions?limit=12');
      setItems(Array.isArray(data) ? data : []);
    } catch (e) {
      Sentry.captureException(e, { tags: { resource: 'friends.suggestions.rail' } });
      // Keep previous items on transient failure; hideWhenEmpty still applies if cold fail.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  const onViewOnMap = useCallback(
    (item: SuggestionCard) => {
      void focusUserOnMap(navigation, {
        userId: item.userId,
        displayName: item.displayName,
        avatarUrl: item.avatarUrl,
        ...(item.verification != null ? { verification: item.verification } : {}),
      });
    },
    [navigation],
  );

  const removeCard = useCallback((userId: string) => {
    setItems((prev) => prev.filter((c) => c.userId !== userId));
  }, []);

  const onDismiss = useCallback(
    (item: SuggestionCard) => {
      appAlert(
        'Hide suggestion?',
        `Remove ${item.displayName} from suggestions.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Snooze 7 days',
            onPress: () => {
              void (async () => {
                setBusyId(item.userId);
                try {
                  await postJson<{ snoozeDays: number }, { ok: true }>(
                    `/friends/suggestions/${item.userId}/dismiss`,
                    { snoozeDays: 7 },
                  );
                  removeCard(item.userId);
                  track('suggestions.dismiss', { mode: 'snooze', surface: 'rail' });
                  setFeedback('Hidden for 7 days');
                  setTimeout(() => setFeedback(null), 2200);
                } catch (e) {
                  appAlert('Could not hide', extractMessage(e, 'Try again.'));
                } finally {
                  setBusyId(null);
                }
              })();
            },
          },
          {
            text: 'Dismiss',
            style: 'destructive',
            onPress: () => {
              void (async () => {
                setBusyId(item.userId);
                try {
                  await postJson<Record<string, never>, { ok: true }>(
                    `/friends/suggestions/${item.userId}/dismiss`,
                    {},
                  );
                  removeCard(item.userId);
                  track('suggestions.dismiss', { mode: 'permanent', surface: 'rail' });
                  setFeedback('Removed from suggestions');
                  setTimeout(() => setFeedback(null), 2200);
                } catch (e) {
                  appAlert('Could not hide', extractMessage(e, 'Try again.'));
                } finally {
                  setBusyId(null);
                }
              })();
            },
          },
        ],
      );
    },
    [removeCard],
  );

  const onAdd = useCallback(async (userId: string) => {
    setBusyId(userId);
    try {
      await postJson<{ userId: string }, { requestId: string }>('/friends/requests', {
        userId,
      });
      track('suggestions.add', { surface: 'rail' });
      setItems((prev) =>
        prev.map((c) =>
          c.userId === userId ? { ...c, hasPendingOutgoing: true } : c,
        ),
      );
    } catch (e) {
      if (isApiError(e) && e.code === 'friends.already_friends') {
        setItems((prev) => prev.filter((c) => c.userId !== userId));
      } else if (isApiError(e) && e.code === 'friends.request_pending') {
        setItems((prev) =>
          prev.map((c) =>
            c.userId === userId ? { ...c, hasPendingOutgoing: true } : c,
          ),
        );
      }
    } finally {
      setBusyId(null);
    }
  }, []);

  if (loading && items.length === 0) {
    return (
      <View style={styles.wrap}>
        <View style={styles.header}>
          <Text style={styles.title}>{translate("People you may know")}</Text>
        </View>
        <View style={styles.loadingRow}>
          <ActivityIndicator color={colors.primary} size="small" />
        </View>
      </View>
    );
  }

  if (hideWhenEmpty && items.length === 0) {
    return null;
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <Text style={styles.title}>{translate("People you may know")}</Text>
        <TouchableOpacity
          onPress={onSeeAll}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={translate("See all suggestions")}
        >
          <Text style={styles.seeAll}>{translate("See all")}</Text>
        </TouchableOpacity>
      </View>
      {feedback ? (
        <Text style={styles.feedback} accessibilityLiveRegion="polite">
          {feedback}
        </Text>
      ) : null}
      <FlatList
        horizontal
        data={items}
        keyExtractor={(i) => i.userId}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const busy = busyId === item.userId;
          const verified =
            item.verification === 'id' || item.verification === 'phone';
          const faces = item.mutualPreview ?? [];
          return (
            <View style={styles.card}>
              <TouchableOpacity
                style={styles.dismissBtn}
                onPress={() => onDismiss(item)}
                disabled={busy}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Hide ${item.displayName}`}
              >
                <Icon name="close" size={14} color={colors.textFaint} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => onOpenProfile(item.userId)}
                accessibilityRole="button"
                accessibilityLabel={`Open profile for ${item.displayName}`}
                style={styles.cardTap}
              >
                <View style={styles.avatarWrap}>
                  <Avatar uri={item.avatarUrl} name={item.displayName} size={56} />
                  {verified ? (
                    <View style={styles.verifiedPip}>
                      <Icon name="check-decagram" size={14} color={colors.accent} />
                    </View>
                  ) : null}
                </View>
                <Text style={styles.name} numberOfLines={1}>
                  {item.displayName}
                </Text>
                <Text style={styles.reason} numberOfLines={1}>
                  {shortReason(item)}
                </Text>
                {faces.length > 0 ? (
                  <View style={styles.previewWrap}>
                    <MutualPreviewStack faces={faces} size={16} />
                  </View>
                ) : null}
              </TouchableOpacity>
              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={styles.mapBtn}
                  onPress={() => onViewOnMap(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`View ${item.displayName} on map`}
                >
                  <Icon name="map-marker-outline" size={16} color={colors.textMuted} />
                </TouchableOpacity>
                {item.hasPendingOutgoing ? (
                  <View style={styles.ghostBtn}>
                    <Text style={styles.ghostText}>{translate("Sent")}</Text>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.addBtn}
                    onPress={() => void onAdd(item.userId)}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={`Add ${item.displayName}`}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color={colors.onPrimary} />
                    ) : (
                      <Text style={styles.addText}>{translate("Add")}</Text>
                    )}
                  </TouchableOpacity>
                )}
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    wrap: {
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.lg,
      marginBottom: spacing.sm,
    },
    title: {
      color: colors.textPrimary,
      fontSize: fontSize.sm,
      fontWeight: '700',
    },
    seeAll: {
      color: colors.primary,
      fontSize: fontSize.sm,
      fontWeight: '600',
    },
    feedback: {
      color: colors.textMuted,
      fontSize: 12,
      paddingHorizontal: spacing.lg,
      marginBottom: spacing.xs,
    },
    loadingRow: {
      height: 120,
      alignItems: 'center',
      justifyContent: 'center',
    },
    list: {
      paddingHorizontal: spacing.lg,
      gap: spacing.sm,
    },
    card: {
      width: 112,
      paddingTop: spacing.sm,
      paddingBottom: spacing.sm,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.md,
      backgroundColor: colors.surfaceRaised,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      alignItems: 'center',
    },
    dismissBtn: {
      position: 'absolute',
      top: 4,
      right: 4,
      zIndex: 2,
      padding: 2,
    },
    cardTap: { alignItems: 'center', width: '100%' },
    avatarWrap: { marginBottom: 6 },
    verifiedPip: {
      position: 'absolute',
      right: -2,
      bottom: -2,
      backgroundColor: colors.surfaceRaised,
      borderRadius: 8,
    },
    name: {
      color: colors.textPrimary,
      fontSize: fontSize.xs,
      fontWeight: '700',
      textAlign: 'center',
      maxWidth: 96,
    },
    reason: {
      color: colors.textMuted,
      fontSize: 10,
      marginTop: 2,
      textAlign: 'center',
      maxWidth: 96,
    },
    previewWrap: {
      marginTop: 4,
      marginBottom: 4,
    },
    actionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 6,
    },
    mapBtn: {
      padding: 6,
    },
    addBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 12,
      backgroundColor: colors.action,
    },
    addText: { color: colors.onPrimary, fontWeight: '700', fontSize: 11 },
    ghostBtn: {
      paddingHorizontal: 8,
      paddingVertical: 5,
    },
    ghostText: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
  });
}
