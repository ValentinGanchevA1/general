import { useLanguage } from '@/i18n/useLanguage';
import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { spacing, useAppTheme, type ThemeColors } from '@/theme';

interface Props {
  bio: string;
  /** Public profile shows an "About" label; self profile is plain text. */
  showTitle?: boolean;
  /** When false, skip horizontal padding (parent already pads). Default true. */
  padded?: boolean;
}

/** Profile bio block — shared by self ProfileScreen and public UserProfileScreen. */
export function ProfileBio({
  bio,
  showTitle = false,
  padded = true,
}: Props): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  return (
    <View style={[styles.section, padded && styles.padded]}>
      {showTitle ? <Text style={styles.title}>{translate("About")}</Text> : null}
      <Text style={styles.bio}>{bio}</Text>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    section: { marginTop: spacing.md },
    padded: { paddingHorizontal: spacing.xl },
    title: {
      color: colors.textPrimary,
      fontSize: 16,
      fontWeight: '700',
      marginBottom: spacing.sm,
    },
    bio: { color: colors.textSecondary, fontSize: 15, lineHeight: 22 },
  });
}
