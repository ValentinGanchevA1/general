import { useLanguage } from '@/i18n/useLanguage';
import React, { useState } from 'react';
import { StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { useAppSelector } from '@/hooks/redux';
import { fontSize, radius, spacing, useAppTheme } from '@/theme';
import { WORLD_MODE_IDS, WORLD_MODES, type WorldModeId } from './worldModes';
import { suggestWorld, WORLD_FITS } from './adaptiveSuggestions';

type Props = { userId: string; onPreview: (id: WorldModeId) => void };

export function AdaptiveWorlds(props: Props): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const [enabled, setEnabled] = useState(false);
  return (
    <View style={[styles.panel, { backgroundColor: colors.surfaceSecondary }]}>
      <View style={styles.row}>
        <Text style={[styles.heading, { color: colors.textPrimary }]}>{translate("Adaptive Worlds")}</Text>
        <Switch accessibilityLabel={translate("Adaptive Worlds")} value={enabled} onValueChange={setEnabled} />
      </View>
      <Text style={[styles.copy, { color: colors.textSecondary }]}>
        {translate("Get a suggestion on this device using your profile interests, goals and activities below. Turn off, open the portal or leave this picker to clear your activity choices.")} </Text>
      {enabled && <Suggestions {...props} />}
    </View>
  );
}

// Unmounting on opt-out also drops the activity list and profile subscription.
function Suggestions({ userId, onPreview }: Props): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const [activities, setActivities] = useState<WorldModeId[]>([]);
  const profile = useAppSelector(state => {
    const current = state.profile.profile;
    return current?.id === userId ? current : null;
  });
  const match = suggestWorld(activities, profile?.interests, profile?.goals);
  return (
    <>
      <Text style={[styles.heading, { color: colors.textPrimary }]}>{translate("What would you like to do?")}</Text>
      <View style={styles.choices}>
        {WORLD_MODE_IDS.map(id => {
          const selected = activities.includes(id);
          return (
            <TouchableOpacity key={id} accessibilityRole="checkbox" accessibilityState={{ checked: selected }}
              onPress={() => setActivities(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id])}
              style={[styles.choice, {
                backgroundColor: selected ? colors.surfaceTertiary : colors.surfacePrimary,
                borderColor: selected ? colors.primary : colors.borderDefault,
              }]}>
              <Text style={{ color: colors.textPrimary }}>{selected ? '\u2713 ' : ''}{WORLD_FITS[id].activity}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {match ? (
        <>
          <Text style={[styles.copy, { color: colors.textSecondary }]}>
            {translate("Suggested for")} {match.reasons.join(' + ')}
          </Text>
          <TouchableOpacity accessibilityRole="button" onPress={() => onPreview(match.id)}
            style={[styles.choice, { borderColor: colors.primary }]}>
            <Text style={[styles.heading, { color: colors.textPrimary }]}>{translate("Preview")} {WORLD_MODES[match.id].label}</Text>
          </TouchableOpacity>
        </>
      ) : (
        <Text style={[styles.copy, { color: colors.textSecondary }]}>{translate("Choose an activity for a suggestion.")}</Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  panel: { padding: spacing.md, borderRadius: radius.lg, marginTop: spacing.md, gap: spacing.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heading: { fontWeight: '700', fontSize: fontSize.md, flexShrink: 1 },
  copy: { fontSize: fontSize.sm, lineHeight: 20 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  choice: { minHeight: 44, paddingHorizontal: spacing.md, justifyContent: 'center', alignItems: 'center',
    borderWidth: 1, borderRadius: radius.pill },
});
