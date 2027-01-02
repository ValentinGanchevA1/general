import { useLanguage } from '@/i18n/useLanguage';
import React, { useMemo } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import type { AchievementStatus } from '@g88/shared';
import { useAchievements } from '@/features/gamification/useAchievements';
import { ScreenHeader } from '@/components/ScreenHeader';
import { EmptyState } from '@/components/EmptyState';
import { SoftErrorBanner } from '@/components/SoftErrorBanner';
import { SkeletonListRow } from '@/components/Skeleton';
import { useAppTheme, type ThemeColors } from '@/theme';

type Styles = ReturnType<typeof createStyles>;

function AchievementRow({ a, styles, colors }: { a: AchievementStatus; styles: Styles; colors: ThemeColors }): React.JSX.Element {
  const pct = a.threshold > 0 ? Math.min(100, Math.round((a.progress / a.threshold) * 100)) : 0;
  return (
    <View style={[styles.row, a.unlocked && styles.rowUnlocked]}>
      <Text style={[styles.emoji, !a.unlocked && styles.emojiLocked]}>{a.icon}</Text>
      <View style={styles.info}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{a.title}</Text>
          {a.unlocked ? <Icon name="check-decagram" size={16} color={colors.premium} /> : null}
        </View>
        <Text style={styles.desc}>{a.description}</Text>
        {!a.unlocked ? (
          <>
            <View style={styles.barTrack}>
              <View style={[styles.barFill, { width: `${pct}%` }]} />
            </View>
            <Text style={styles.progressText}>
              {a.progress}/{a.threshold}
            </Text>
          </>
        ) : null}
      </View>
    </View>
  );
}

export function AchievementsScreen(): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { achievements, loading, error, refresh } = useAchievements();
  const unlockedCount = achievements.filter((a) => a.unlocked).length;
  const showErrorEmpty = error != null && achievements.length === 0 && !loading;

  return (
    <View style={styles.container}>
      <ScreenHeader title={translate("Achievements")} />

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={refresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surfaceRaised}
          />
        }
      >
        {error != null && achievements.length > 0 ? (
          <SoftErrorBanner onRetry={refresh} />
        ) : null}
        {achievements.length > 0 ? (
          <Text style={styles.summary}>
            {unlockedCount} {translate("of")} {achievements.length} {translate("unlocked")} </Text>
        ) : loading ? (
          <>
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
            title={translate("Couldn't load achievements")}
            body={translate("Check your connection and try again.")}
            actionLabel={translate("Retry")}
            onAction={refresh}
          />
        ) : null}

        {achievements.map((a) => (
          <AchievementRow key={a.id} a={a} styles={styles} colors={colors} />
        ))}
      </ScrollView>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    flex: { flex: 1 },
    content: { paddingBottom: 40 },
    summary: { color: colors.textMuted, fontSize: 14, textAlign: 'center', marginBottom: 16 },
    row: {
      flexDirection: 'row',
      marginHorizontal: 20,
      marginBottom: 12,
      padding: 16,
      backgroundColor: colors.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 14,
      opacity: 0.7,
    },
    rowUnlocked: { opacity: 1, borderColor: colors.premiumBorder },
    emoji: { fontSize: 32 },
    emojiLocked: { opacity: 0.4 },
    info: { flex: 1, gap: 4 },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    title: { color: colors.textPrimary, fontSize: 16, fontWeight: '700' },
    desc: { color: colors.textMuted, fontSize: 13 },
    barTrack: { height: 6, backgroundColor: colors.border, borderRadius: 3, overflow: 'hidden', marginTop: 6 },
    barFill: { height: 6, backgroundColor: colors.primary, borderRadius: 3 },
    progressText: { color: colors.textFaint, fontSize: 11, marginTop: 4 },
  });
}
