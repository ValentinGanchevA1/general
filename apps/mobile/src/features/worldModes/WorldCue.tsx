import { useLanguage } from '@/i18n/useLanguage';
import { WorldBackdrop, WorldIcon } from '@/features/worldModes/WorldArt';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useAppSelector } from '@/hooks/redux';
import type { RootStackParamList } from '@/navigation/AppNavigator';
import { useAppTheme } from '@/theme';
import { WorldReveal } from './WorldReveal';
import { useWorldModeVisuals } from './useWorldModeVisuals';
import { WORLD_MODES, type WorldModeId } from './worldModes';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type Surface = 'Connections' | 'Discover' | 'Pulse' | 'Identity';

const links = {
  friends: { label: 'View your friends', open: (n: Nav) => n.navigate('Social', { screen: 'FriendsList' }) },
  people: { label: 'Find people you may know', open: (n: Nav) => n.navigate('Social', { screen: 'Suggestions' }) },
  places: { label: 'Revisit saved places', open: (n: Nav) => n.navigate('Account', { screen: 'SavedPlaces' }) },
  events: { label: 'Explore local events', open: (n: Nav) => n.navigate('Main', { screen: 'Pulse', params: { filter: 'events' } }) },
  market: { label: 'Browse the marketplace', open: (n: Nav) => n.navigate('Commerce', { screen: 'Marketplace' }) },
  goals: { label: 'Explore challenges', open: (n: Nav) => n.navigate('Gamification', { screen: 'Challenges' }) },
  profile: { label: 'Edit your profile', open: (n: Nav) => n.navigate('Account', { screen: 'ProfileEdit' }) },
  fusion: { label: 'Customize World Fusion', open: (n: Nav) => n.navigate('Account', { screen: 'WorldFusion' }) },
  discover: { label: 'Explore nearby', open: (n: Nav) => n.navigate('Main', { screen: 'Discover' }) },
};

const suggestions: Record<WorldModeId, keyof typeof links> = {
  nexus: 'discover', noir: 'friends', profiler: 'profile', pathfinder: 'places',
  nocturne: 'events', diplomat: 'people', architect: 'events', bazaar: 'market',
  vanguard: 'goals', sanctuary: 'places',
};

function shortcut(surface: Surface, id: WorldModeId) {
  if (surface === 'Identity') return links.fusion;
  if (surface === 'Connections') {
    return id === 'diplomat' || id === 'profiler' ? links.people : links.friends;
  }
  const link = suggestions[id];
  if (surface === 'Pulse' && link === 'events') return links.discover;
  if (surface === 'Discover' && link === 'discover') return links.events;
  return links[link];
}

type Props = Readonly<{ surface: Surface; children?: React.ReactNode }>;

export function WorldCue({ surface, children }: Props): React.JSX.Element {
  const { t: translate } = useLanguage();
  const navigation = useNavigation<Nav>();
  const { colors } = useAppTheme();
  const visuals = useWorldModeVisuals();
  const discovery = useAppSelector(({ auth, worldFusion }) =>
    worldFusion.hydrated && worldFusion.ownerId === auth.user?.id ? worldFusion.discoveryWorld : null,
  );
  const id = discovery ?? visuals.id;
  if (!id || (id === 'nexus' && !visuals.id)) return <>{children}</>;

  const primary = WORLD_MODES[visuals.id ?? 'nexus'];
  const label = discovery && discovery !== primary.id
    ? primary.label + ' + ' + WORLD_MODES[discovery].label
    : primary.label;
  const action = shortcut(surface, id);
  const accent = visuals.active ? visuals.accent : colors.textPrimary;

  return (
    <WorldReveal identity={label}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + ', ' + translate(action.label)}
        onPress={() => action.open(navigation)}
        style={({ pressed }) => [
          styles.row,
          { backgroundColor: colors.surfaceSecondary,
            borderColor: visuals.active ? accent : colors.borderDefault, opacity: pressed ? 0.75 : 1 },
        ]}
      >
        <WorldBackdrop id={primary.id} radius={16} compact />
        <WorldIcon id={primary.id} />
        <View style={styles.copy}>
          <Text style={[styles.label, { color: accent }]}>{label}</Text>
          <Text style={[styles.action, { color: colors.textPrimary }]}>{translate(action.label)}</Text>
        </View>
        <Icon name="chevron-right" size={20} color={colors.textSecondary} />
      </Pressable>
    </WorldReveal>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginVertical: 8, minHeight: 60, borderWidth: 1, borderRadius: 16,
    paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', gap: 12, alignItems: 'center' },
  copy: { flex: 1 },
  label: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6 },
  action: { fontSize: 15, fontWeight: '600', marginTop: 2 },
});
