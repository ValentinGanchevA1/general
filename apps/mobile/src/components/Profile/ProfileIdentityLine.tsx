import { useLanguage } from '@/i18n/useLanguage';
import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { fontSize, spacing, useAppTheme, type ThemeColors } from '@/theme';

export type ProfileIdentityLineProps = {
  /** Pre-formatted via formatPublicIdentityParts. */
  identityLine: string | null;
  hometownLine: string | null;
  /**
   * self = optional press → edit; other = static display.
   * Default other.
   */
  mode?: 'self' | 'other';
  onPress?: () => void;
  /** Self empty state copy when nothing public yet. */
  emptyHint?: string;
  /**
   * other-mode horizontal alignment.
   * Profile hero and map person sheet center; compact rows can use start.
   */
  align?: 'center' | 'start';
};

/**
 * Hometown + identity chips under the hero name.
 * Presentational only — caller formats lines.
 */
export function ProfileIdentityLine({
  identityLine,
  hometownLine,
  mode = 'other',
  onPress,
  emptyHint = 'Add gender, nationality · Edit',
  align = 'center',
}: ProfileIdentityLineProps): React.JSX.Element | null {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const hasContent = Boolean(identityLine || hometownLine);

  if (mode === 'self') {
    return (
      <TouchableOpacity
        style={styles.selfBox}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={translate("Edit public identity")}
      >
        {hasContent ? (
          <>
            {hometownLine ? <Text style={styles.line}>{hometownLine}</Text> : null}
            {identityLine ? <Text style={styles.line}>{identityLine}</Text> : null}
            <Text style={styles.hint}>{translate("Visible on profile · Edit")}</Text>
          </>
        ) : (
          <>
            <Text style={styles.empty}>{translate("No public identity details")}</Text>
            <Text style={styles.hint}>{emptyHint}</Text>
          </>
        )}
      </TouchableOpacity>
    );
  }

  if (!hasContent) return null;

  return (
    <View
      style={[
        styles.otherWrap,
        align === 'start' ? styles.otherWrapStart : null,
      ]}
    >
      {hometownLine ? (
        <Text style={[styles.originLine, align === 'start' ? styles.textStart : null]}>
          {hometownLine}
        </Text>
      ) : null}
      {identityLine ? (
        <Text style={[styles.identityLine, align === 'start' ? styles.textStart : null]}>
          {identityLine}
        </Text>
      ) : null}
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    otherWrap: {
      alignItems: 'center',
      gap: 2,
    },
    otherWrapStart: {
      alignItems: 'flex-start',
    },
    textStart: {
      textAlign: 'left',
    },
    originLine: { color: colors.textMuted, fontSize: 14, textAlign: 'center' },
    identityLine: { color: colors.textFaint, fontSize: 13, textAlign: 'center' },
    selfBox: {
      marginTop: spacing.sm,
      marginHorizontal: spacing.xl,
      marginBottom: spacing.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      borderRadius: 12,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
      gap: 2,
    },
    line: {
      color: colors.textMuted,
      fontSize: fontSize.sm,
      fontWeight: '500',
    },
    empty: {
      color: colors.textFaint,
      fontSize: fontSize.sm,
    },
    hint: {
      color: colors.primary,
      fontSize: 12,
      fontWeight: '600',
      marginTop: 4,
    },
  });
}
