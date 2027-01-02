import { useLanguage } from '@/i18n/useLanguage';
import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { spacing, radius, useAppTheme, type ThemeColors } from '@/theme';

interface Props {
  onPress: () => void;
}

/** Bottom-of-profile Premium upsell — free users only. */
export function ProfilePremiumCard({ onPress }: Props): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  return (
    <TouchableOpacity style={styles.upgradeCard} onPress={onPress} accessibilityRole="button">
      <View style={styles.upgradeContent}>
        <Icon name="crown" size={26} color={colors.premium} />
        <View style={styles.upgradeText}>
          <Text style={styles.upgradeTitle}>{translate("Upgrade to Premium")}</Text>
          <Text style={styles.upgradeSubtitle}>{translate("More reach · who viewed you")}</Text>
        </View>
      </View>
      <Icon name="chevron-right" size={22} color={colors.textMuted} />
    </TouchableOpacity>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    upgradeCard: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: spacing.xl,
      marginTop: spacing.lg,
      padding: spacing.md,
      backgroundColor: colors.surfaceRaised,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.premiumBorder,
    },
    upgradeContent: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
    upgradeText: { flex: 1 },
    upgradeTitle: { color: colors.premium, fontWeight: '700', fontSize: 15 },
    upgradeSubtitle: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
  });
}
