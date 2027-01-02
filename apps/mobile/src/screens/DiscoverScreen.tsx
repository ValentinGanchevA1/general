import { useLanguage } from '@/i18n/useLanguage';
import { WorldBackdrop, WorldIcon } from '@/features/worldModes/WorldArt';
import { WorldCue } from '@/features/worldModes/WorldCue';
import React, { useCallback, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { NexaEntityGlyph, type NexaEntityGlyphKind } from '@/components/Brand/NexaEntityGlyph';
import { ScreenHeader } from '@/components/ScreenHeader';
import type { RootStackParamList } from '@/navigation/AppNavigator';
import { openRootScreen } from '@/navigation/openRootScreen';
import { fontSize, radius, spacing, useAppTheme, type ThemeColors } from '@/theme';
import { WORLD_MODES } from '@/features/worldModes/worldModes';
import { useWorldModeVisuals } from '@/features/worldModes/useWorldModeVisuals';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type DiscoverTone = 'discovery' | 'action' | 'neutral';

interface DiscoverLane {
  id: 'people' | 'events' | 'marketplace' | 'suggestions';
  title: string;
  detail: string;
  action: string;
  entityGlyph?: NexaEntityGlyphKind;
  icon?: string;
  tone: DiscoverTone;
}

const LANES: readonly DiscoverLane[] = [
  {
    id: 'people',
    title: 'Nearby people',
    detail: 'Return to the map and discover people in the current area.',
    action: 'Open map',
    entityGlyph: 'person',
    tone: 'action',
  },
  {
    id: 'events',
    title: 'Local events',
    detail: 'See event signals and activity without leaving local context.',
    action: 'Explore events',
    entityGlyph: 'event',
    tone: 'discovery',
  },
  {
    id: 'marketplace',
    title: 'Marketplace',
    detail: 'Browse nearby listings and wanted posts.',
    action: 'Browse listings',
    entityGlyph: 'listing',
    tone: 'neutral',
  },
  {
    id: 'suggestions',
    title: 'People you may know',
    detail: 'Explore connection suggestions based on your existing graph.',
    action: 'See suggestions',
    icon: 'account-search-outline',
    tone: 'action',
  },
] as const;

export function DiscoverScreen(): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const worldVisuals = useWorldModeVisuals();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const navigation = useNavigation<Nav>();

  const openLane = useCallback((lane: DiscoverLane['id']): void => {
    if (lane === 'people') {
      navigation.navigate('Main', { screen: 'Map' });
      return;
    }
    if (lane === 'events') {
      navigation.navigate('Main', { screen: 'Pulse', params: { filter: 'events' } });
      return;
    }
    if (lane === 'marketplace') {
      openRootScreen(navigation, 'Marketplace');
      return;
    }
    openRootScreen(navigation, 'Suggestions');
  }, [navigation]);

  return (
    <View style={styles.root}>
      <ScreenHeader title={translate("Discover")} bordered />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.hero, worldVisuals.active ? { borderColor: worldVisuals.accent } : undefined]} accessibilityRole="summary">
          {worldVisuals.id ? <WorldBackdrop id={worldVisuals.id} radius={radius.xl} animated /> : null}
          <View style={[styles.heroGlyph, worldVisuals.active ? { backgroundColor: worldVisuals.glow, borderColor: worldVisuals.accent } : undefined]}>
            {worldVisuals.id ? <WorldIcon id={worldVisuals.id} /> : <MaterialCommunityIcons name="compass-outline" size={24} color={colors.discovery} />}
          </View>
          <View style={styles.heroCopy}>
            <Text style={[styles.eyebrow, worldVisuals.active ? { color: worldVisuals.accent } : undefined]}>
              {worldVisuals.id ? 'NEXUS // ' + WORLD_MODES[worldVisuals.id].label.toUpperCase() : translate("NEXUS DISCOVERY")}
            </Text>
            <Text style={styles.heroTitle}>{translate("Choose a local discovery lane")}</Text>
            <Text style={styles.heroBody}>
              {translate("The map stays home. Discover gives you focused paths into people, events and local activity.")} </Text>
          </View>
        </View>

        <WorldCue surface="Discover" />
        <Text style={styles.sectionTitle}>{translate("Explore nearby")}</Text>
        <View style={styles.grid}>
          {LANES.map((lane) => {
            const accent = lane.tone === 'discovery'
              ? colors.discovery
              : lane.tone === 'action'
                ? colors.actionPrimary
                : colors.textSecondary;
            const surface = lane.tone === 'discovery'
              ? colors.discoverySoft
              : lane.tone === 'action'
                ? colors.actionSoft
                : colors.surfaceSecondary;
            const border = lane.tone === 'discovery'
              ? colors.discoveryBorderSoft
              : lane.tone === 'action'
                ? colors.actionBorderSoft
                : colors.borderSubtle;

            return (
              <Pressable
                key={lane.id}
                accessibilityRole="button"
                accessibilityLabel={`${lane.title}. ${lane.action}`}
                onPress={() => openLane(lane.id)}
                style={({ pressed }) => [
                  styles.card,
                  { backgroundColor: colors.surfacePrimary, borderColor: border },
                  pressed && styles.pressed,
                ]}
              >
                <View style={[styles.cardGlyph, { backgroundColor: surface, borderColor: border }]}>
                  {lane.entityGlyph ? (
                    <NexaEntityGlyph
                      kind={lane.entityGlyph}
                      size={22}
                      color={accent}
                      fillColor={surface}
                    />
                  ) : lane.icon ? (
                    <MaterialCommunityIcons name={lane.icon} size={22} color={accent} />
                  ) : null}
                </View>
                <Text style={styles.cardTitle}>{translate(lane.title)}</Text>
                <Text style={styles.cardBody}>{translate(lane.detail)}</Text>
                <View style={styles.cardActionRow}>
                  <Text style={[styles.cardAction, { color: accent }]}>{translate(lane.action)}</Text>
                  <MaterialCommunityIcons name="arrow-right" size={17} color={accent} />
                </View>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.note}>
          <MaterialCommunityIcons name="map-marker-radius-outline" size={20} color={colors.discovery} />
          <Text style={styles.noteText}>
            {translate("Nearby ranking and location privacy still come from the existing map and discovery systems. This hub does not request or store new location data.")} </Text>
        </View>
      </ScrollView>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    content: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.xxl },
    hero: {
      flexDirection: 'row',
      gap: spacing.md,
      padding: spacing.lg,
      borderRadius: radius.xl,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.discoveryBorderSoft,
      backgroundColor: colors.surfacePrimary,
    },
    heroGlyph: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.discoverySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.discoveryBorderSoft,
    },
    heroCopy: { flex: 1, minWidth: 0 },
    eyebrow: { color: colors.discovery, fontSize: 10, fontWeight: '800', letterSpacing: 1.1 },
    heroTitle: { color: colors.textPrimary, fontSize: fontSize.lg, lineHeight: 24, fontWeight: '800', marginTop: 3 },
    heroBody: { color: colors.textSecondary, fontSize: fontSize.sm, lineHeight: 19, marginTop: 5 },
    sectionTitle: { color: colors.textTertiary, fontSize: 11, fontWeight: '800', letterSpacing: 0.9, textTransform: 'uppercase', marginTop: spacing.xl, marginBottom: spacing.sm },
    grid: { gap: spacing.sm },
    card: {
      minHeight: 132,
      borderRadius: radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      padding: spacing.lg,
    },
    cardGlyph: { width: 42, height: 42, borderRadius: 21, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
    cardTitle: { color: colors.textPrimary, fontSize: fontSize.md, fontWeight: '800', marginTop: spacing.sm },
    cardBody: { color: colors.textSecondary, fontSize: fontSize.sm, lineHeight: 19, marginTop: 4 },
    cardActionRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: spacing.sm, alignSelf: 'flex-start' },
    cardAction: { fontSize: fontSize.sm, fontWeight: '800' },
    note: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surfaceSecondary },
    noteText: { flex: 1, color: colors.textTertiary, fontSize: fontSize.xs, lineHeight: 17 },
    pressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
  });
}
