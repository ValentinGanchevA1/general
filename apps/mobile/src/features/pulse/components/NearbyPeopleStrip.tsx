import { useLanguage } from '@/i18n/useLanguage';
// apps/mobile/src/features/pulse/components/NearbyPeopleStrip.tsx
//
// Horizontal strip of nearby user avatars, reading from existing discovery
// slice (no new fetch). Empty when the user hasn't visited Map yet — fine.
// "+N more" expands the strip so every nearby user is reachable.

import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { DiscoveryPoint, EntityPoint, UserMeta } from '@g88/shared';

import { Avatar } from '@/components/Avatar';
import { useAppTheme, type ThemeColors } from '@/theme';

interface Props {
  points: DiscoveryPoint[];
  onTapUser: (userId: string) => void;
  /** How many avatars show before the "+N more" chip. Default 6. */
  maxVisible?: number;
}

export function NearbyPeopleStrip(props: Props): React.JSX.Element | null {
  const { t: translate } = useLanguage();
  const { points, onTapUser, maxVisible = 6 } = props;
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [expanded, setExpanded] = useState(false);

  const users = useMemo<EntityPoint[]>(
    () => points.filter((p): p is EntityPoint => p.kind === 'user').slice(0, 50),
    [points],
  );

  if (users.length === 0) return null;

  const visible = expanded ? users : users.slice(0, maxVisible);
  const overflow = expanded ? 0 : Math.max(0, users.length - maxVisible);

  return (
    <View style={styles.section}>
      <TouchableOpacity
        style={styles.sectionHeader}
        onPress={() => setExpanded((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={
          expanded
            ? `Collapse nearby list, ${users.length} people`
            : `Nearby ${users.length} people. Tap to expand.`
        }
      >
        <Text style={styles.sectionTitle}>{translate("⭐ Nearby")}</Text>
        <Text style={styles.sectionCount}>{users.length}</Text>
        {users.length > maxVisible ? (
          <Text style={styles.expandHint}>{expanded ? translate("Show less") : translate("See all")}</Text>
        ) : null}
      </TouchableOpacity>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        {visible.map((u) => {
          const meta = u.meta as UserMeta;
          const name = meta.displayName ?? '?';
          const first = (name.split(' ')[0] ?? '').slice(0, 8);
          return (
            <TouchableOpacity
              key={u.id}
              style={styles.userItem}
              onPress={() => onTapUser(u.id)}
              testID={`nearby-user-${u.id}`}
              accessibilityRole="button"
              accessibilityLabel={name}
            >
              <Avatar
                uri={meta.avatarUrl}
                name={name}
                size={48}
                online={meta.online === true}
              />
              <Text style={styles.name} numberOfLines={1}>
                {first}
              </Text>
            </TouchableOpacity>
          );
        })}

        {overflow > 0 && (
          <TouchableOpacity
            style={styles.userItem}
            onPress={() => setExpanded(true)}
            testID="nearby-more"
            accessibilityRole="button"
            accessibilityLabel={`Show ${overflow} more nearby people`}
          >
            <View style={[styles.avatar, styles.overflowAvatar]}>
              <Text style={styles.overflowText}>+{overflow}</Text>
            </View>
            <Text style={styles.name}>{translate("more")}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    section: { paddingTop: 2, paddingBottom: 2 },
    sectionHeader: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 16,
      marginBottom: 4,
    },
    sectionTitle: { color: colors.textPrimary, fontSize: 14, fontWeight: '600' },
    sectionCount: {
      color: colors.primary,
      fontSize: 12,
      fontWeight: '700',
      backgroundColor: colors.surfaceAlt,
      paddingHorizontal: 8,
      paddingVertical: 1,
      borderRadius: 8,
    },
    expandHint: { color: colors.textFaint, fontSize: 12, marginLeft: 'auto' },
    scroll: { paddingHorizontal: 12, paddingVertical: 4, gap: 12 },
    userItem: { alignItems: 'center', width: 56, minHeight: 64 },
    avatar: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: colors.surfaceAlt,
      borderWidth: 2,
      borderColor: colors.borderStrong,
      justifyContent: 'center',
      alignItems: 'center',
    },
    overflowAvatar: { backgroundColor: colors.bg },
    overflowText: { color: colors.textSecondary, fontWeight: '700', fontSize: 13 },
    name: {
      color: colors.textSecondary,
      fontSize: 11,
      marginTop: 4,
      maxWidth: 56,
      textAlign: 'center',
    },
  });
}
