import { useLanguage } from '@/i18n/useLanguage';
import React, { useMemo, useState } from 'react';
import {
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import type { LeaderboardEntry, LeaderboardScope } from '@g88/shared';
import { useLeaderboard } from '@/features/gamification/useLeaderboard';
import { WeeklyRibbon } from '@/features/gamification/WeeklyRibbon';
import { ScreenHeader } from '@/components/ScreenHeader';
import { EmptyState } from '@/components/EmptyState';
import { SkeletonListRow } from '@/components/Skeleton';
import { useAppTheme, type ThemeColors } from '@/theme';

const MEDALS: Record<number, string> = { 1: '🥇', 2: '🥈', 3: '🥉' };

type LeaderboardStyles = ReturnType<typeof createStyles>;

function Avatar({ entry, styles }: { entry: LeaderboardEntry; styles: LeaderboardStyles }): React.JSX.Element {
  if (entry.avatarUrl) return <Image source={{ uri: entry.avatarUrl }} style={styles.avatar} />;
  const initials = entry.displayName
    .split(' ')
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase()
    .slice(0, 2);
  return (
    <View style={[styles.avatar, styles.avatarPlaceholder]}>
      <Text style={styles.avatarInitials}>{initials || '?'}</Text>
    </View>
  );
}

function Row({ entry, styles }: { entry: LeaderboardEntry; styles: LeaderboardStyles }): React.JSX.Element {
  const { t: translate } = useLanguage();
  return (
    <View style={[styles.row, entry.isMe && styles.rowMe]}>
      <Text style={styles.rank}>{MEDALS[entry.rank] ?? entry.rank}</Text>
      <Avatar entry={entry} styles={styles} />
      <View style={styles.info}>
        <Text style={styles.name} numberOfLines={1}>
          {entry.displayName}
          {entry.isMe ? ' (you)' : ''}
        </Text>
        <Text style={styles.level}>{translate("Level")} {entry.level}</Text>
      </View>
      <Text style={styles.xp}>{entry.xp.toLocaleString()} XP</Text>
    </View>
  );
}

export function LeaderboardScreen(): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [scope, setScope] = useState<LeaderboardScope>('weekly');
  const { page, loading, error, refresh } = useLeaderboard(scope);

  const meOffPage =
    page?.me != null && !page.entries.some((e) => e.userId === page.me!.userId);
  const showErrorEmpty = error != null && page == null && !loading;

  return (
    <View style={styles.container}>
      <ScreenHeader title={translate("Leaderboard")} />

      <View style={styles.tabs}>
        {(['weekly', 'all_time'] as LeaderboardScope[]).map((s) => (
          <TouchableOpacity
            key={s}
            style={[styles.tab, scope === s && styles.tabActive]}
            onPress={() => setScope(s)}
          >
            <Text style={[styles.tabText, scope === s && styles.tabTextActive]}>
              {s === 'weekly' ? translate("This week") : translate("All time")}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={refresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surface}
          />
        }
      >
        {scope === 'weekly' && page?.resetsAt ? (
          <WeeklyRibbon resetsAt={page.resetsAt} me={page.me} />
        ) : null}

        {page == null && loading ? (
          <>
            <SkeletonListRow />
            <SkeletonListRow />
            <SkeletonListRow />
            <SkeletonListRow />
            <SkeletonListRow />
            <SkeletonListRow />
          </>
        ) : showErrorEmpty ? (
          <EmptyState
            variant="plain"
            icon="alert-circle-outline"
            title={translate("Couldn't load leaderboard")}
            body={translate("Check your connection and try again.")}
            actionLabel={translate("Retry")}
            onAction={refresh}
          />
        ) : page && page.entries.length === 0 ? (
          <EmptyState
            variant="plain"
            icon="trophy-outline"
            title={translate("No ranked players yet")}
            body={translate("Earn XP to climb the leaderboard.")}
          />
        ) : (
          page?.entries.map((e) => <Row key={e.userId} entry={e} styles={styles} />)
        )}
      </ScrollView>

      {meOffPage && page?.me ? (
        <View style={styles.meFooter}>
          <Row entry={page.me} styles={styles} />
        </View>
      ) : null}
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    content: { paddingBottom: 24 },
    tabs: { flexDirection: 'row', marginHorizontal: 20, marginBottom: 12, gap: 8 },
    tab: {
      flex: 1,
      paddingVertical: 10,
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
    },
    tabActive: { backgroundColor: colors.primaryMutedBg, borderColor: colors.primary },
    tabText: { color: colors.textMuted, fontWeight: '600' },
    tabTextActive: { color: colors.primary },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: 20,
      marginBottom: 8,
      padding: 12,
      backgroundColor: colors.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 12,
    },
    rowMe: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
    rank: { color: colors.textPrimary, fontSize: 16, fontWeight: '700', width: 28, textAlign: 'center' },
    avatar: { width: 40, height: 40, borderRadius: 20 },
    avatarPlaceholder: { backgroundColor: colors.surfaceAlt, justifyContent: 'center', alignItems: 'center' },
    avatarInitials: { color: colors.primary, fontWeight: '700' },
    info: { flex: 1 },
    name: { color: colors.textPrimary, fontSize: 15, fontWeight: '600' },
    level: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
    xp: { color: colors.primary, fontSize: 14, fontWeight: '700' },
    meFooter: {
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: colors.surfaceAlt,
      backgroundColor: colors.bg,
    },
  });
}
