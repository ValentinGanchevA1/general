import { useLanguage } from '@/i18n/useLanguage';
import { AdaptiveWorlds } from './AdaptiveWorlds';
import { WorldPortal } from './WorldPortal';
import { NexaWorldPortalTransition } from './NexaWorldPortalTransition';
import { WorldBackdrop, WorldIcon } from '@/features/worldModes/WorldArt';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { ScreenHeader } from '@/components/ScreenHeader';
import { useAppDispatch, useAppSelector } from '@/hooks/redux';
import type { AccountStackParamList } from '@/navigation/stacks';
import { fontSize, radius, spacing, useAppTheme, type ThemeColors } from '@/theme';
import { worldModePalettes } from '@/theme/worldModePalettes';

import {
  WORLD_MODES,
  WORLD_MODE_IDS,
  type WorldModeCategory,
  type WorldModeId,
} from './worldModes';
import {
  activateWorldMode,
  clearWorldModeError,
  completeFirstRunWorldSelection,
  skipWorldSelectionForSession,
} from './worldModesSlice';

type CategoryFilter = WorldModeCategory | 'all';

const FILTERS: ReadonlyArray<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'social', label: 'Social' },
  { id: 'explore', label: 'Explore' },
  { id: 'create', label: 'Create' },
  { id: 'lifestyle', label: 'Lifestyle' },
];

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
    eyebrow: { color: colors.textSecondary, fontSize: fontSize.xs, letterSpacing: 1.6, fontWeight: '800' },
    heroTitle: { color: colors.textPrimary, fontSize: fontSize.xxl, fontWeight: '800', marginTop: spacing.sm },
    intro: { color: colors.textSecondary, marginTop: spacing.sm, fontSize: fontSize.md, lineHeight: 22 },
    filters: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl, marginBottom: spacing.lg },
    filter: { minHeight: 44, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderDefault, backgroundColor: colors.surfacePrimary },
    filterActive: { backgroundColor: colors.surfaceTertiary, borderColor: colors.primary },
    filterLabel: { color: colors.textSecondary, fontWeight: '700', fontSize: fontSize.sm },
    filterLabelActive: { color: colors.textPrimary },
    grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.md },
    card: { width: '48%', minHeight: 166, backgroundColor: colors.surfaceSecondary, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderSubtle },
    cardSymbol: { marginBottom: spacing.sm },
    cardName: { color: colors.textPrimary, fontSize: fontSize.md, fontWeight: '800' },
    cardSubtitle: { color: colors.textSecondary, fontSize: fontSize.xs, marginTop: 5, lineHeight: 17 },
    tag: { color: colors.textSecondary, fontSize: 10, textTransform: 'uppercase', fontWeight: '800', letterSpacing: 0.7, marginTop: spacing.md },
    preview: { marginTop: spacing.xl, backgroundColor: colors.surfaceSecondary, borderRadius: radius.xl, borderWidth: 1, padding: spacing.lg },
    previewTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    previewTitle: { color: colors.textPrimary, fontSize: fontSize.xl, fontWeight: '800', marginTop: spacing.sm },
    previewBody: { color: colors.textSecondary, fontSize: fontSize.sm, lineHeight: 20, marginTop: spacing.sm },
    bullet: { color: colors.textPrimary, fontSize: fontSize.sm, marginTop: spacing.sm },
    activeLabel: { fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 0.5 },
    footer: { backgroundColor: colors.bg, borderTopColor: colors.borderSubtle, borderTopWidth: 1, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xl },
    cta: { minHeight: 50, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
    ctaText: { color: colors.bg, fontSize: fontSize.md, fontWeight: '800' },
    error: { color: colors.danger, fontSize: fontSize.sm, marginBottom: spacing.sm },
    hint: { color: colors.textTertiary, textAlign: 'center', marginTop: spacing.sm, fontSize: fontSize.xs },
    scopeNote: { color: colors.textSecondary, backgroundColor: colors.surfaceSecondary, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.md, fontSize: fontSize.xs, lineHeight: 18 },
    skipAction: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xs },
    skipText: { color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '700' },
  });
}

export interface WorldModesScreenProps {
  /** Present only when this screen is the mandatory-but-skippable first-run step. */
  onComplete?: () => void;
}

export function WorldModesScreen(props: WorldModesScreenProps = {}): React.JSX.Element {
  const account = useAppSelector(state => state.auth.user?.id);
  return <WorldPicker key={account ?? null} {...props} />;
}

function WorldPicker({ onComplete }: WorldModesScreenProps): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors, scheme } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const navigation = useNavigation<NativeStackNavigationProp<AccountStackParamList>>();
  const dispatch = useAppDispatch();
  const userId = useAppSelector((state) => state.auth.user?.id ?? null);
  const { selectedId, ownerId, hydrated: loaded, saving, error } = useAppSelector((state) => state.worldModes);
  const hydrated = loaded && ownerId === userId;
  const [portal, setPortal] = useState(false);
  const [entering, setEntering] = useState<WorldModeId | null>(null);
  const discovery = useAppSelector(({ worldFusion }) =>
    worldFusion.hydrated && worldFusion.ownerId === userId ? worldFusion.discoveryWorld : null,
  );
  const finish = useCallback(() => {
    if (navigation.isFocused()) navigation.goBack();
    else setEntering(null);
  }, [navigation]);
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [requestedPreviewId, setRequestedPreviewId] = useState<WorldModeId | null>(null);
  const previewId = requestedPreviewId ?? selectedId;

  const visibleIds = useMemo(
    () => WORLD_MODE_IDS.filter((id) => filter === 'all' || WORLD_MODES[id].category === filter),
    [filter],
  );
  const preview = WORLD_MODES[previewId];
  const accent = scheme === 'dark' ? worldModePalettes[previewId].accent : colors.textPrimary;
  const isActive = selectedId === previewId;

  const activate = async (): Promise<void> => {
    if (!userId || saving || !hydrated || (!onComplete && isActive)) return;
    try {
      if (onComplete) {
        await dispatch(completeFirstRunWorldSelection({ userId, id: previewId })).unwrap();
        onComplete();
        return;
      }
      await dispatch(activateWorldMode({ userId, id: previewId })).unwrap();
      if (portal) setEntering(previewId);
      else navigation.goBack();
    } catch {
      // Rejection is displayed through the Redux error state below.
    }
  };

  const skipFirstRun = async (): Promise<void> => {
    if (!onComplete || !userId || saving || !hydrated) return;
    try {
      await dispatch(completeFirstRunWorldSelection({ userId, id: 'nexus' })).unwrap();
    } catch {
      // Storage failure must never trap a new user outside the application.
      // The first-run marker remains on disk, so a later launch can retry.
      dispatch(skipWorldSelectionForSession());
    }
    onComplete();
  };

  if (entering && hydrated) {
    return <NexaWorldPortalTransition worldId={entering} onComplete={finish} />;
  }

  return (
    <View style={styles.root}>
      <ScreenHeader title={onComplete ? translate("Choose Your World") : translate("World Modes")} bordered />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {!onComplete && (
          <TouchableOpacity
            accessibilityRole="button"
            testID="world-portal-toggle"
            disabled={!hydrated || saving || !userId}
            onPress={() => {
              if (portal) setRequestedPreviewId(null);
              setPortal(!portal);
            }}
            style={[styles.filter, { marginTop: spacing.md }]}
          >
            <Text style={styles.filterLabel}>{portal ? translate("Cancel preview · Back to cards") : translate("Open World Portal")}</Text>
          </TouchableOpacity>
        )}
        {!onComplete && !portal && hydrated && userId && !saving && (
          <AdaptiveWorlds userId={userId} onPreview={id => {
            dispatch(clearWorldModeError());
            setRequestedPreviewId(id);
            setPortal(true);
          }} />
        )}
        {portal ? (
          <WorldPortal id={previewId} discovery={discovery} disabled={!hydrated || saving || !userId}
            onSelect={(id) => { dispatch(clearWorldModeError()); setRequestedPreviewId(id); }} />
        ) : (
          <>
            <Text style={[styles.eyebrow, { marginTop: spacing.xl }]}>{translate("NEXUS WORLDS 2.0")}</Text>
            <Text style={styles.heroTitle}>{translate("Choose your world.")}</Text>
            <Text style={styles.intro}>{onComplete ? translate("Choose the world that best fits your experience. You can switch worlds later in Identity.") : translate("Same people. Same places. A new perspective. Preview freely. Your privacy and access stay the same.")}</Text>
            <Text style={styles.scopeNote}>{translate("Select a card to preview its artwork. Activate the World to use it across the app.")}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
              {FILTERS.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  onPress={() => setFilter(item.id)}
                  style={[styles.filter, filter === item.id ? styles.filterActive : undefined]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: filter === item.id }}
                  accessibilityLabel={translate('Filter World Modes') + ': ' + translate(item.label)}
                  testID={'world-filter-' + item.id}
                >
                  <Text style={[styles.filterLabel, filter === item.id ? styles.filterLabelActive : undefined]}>{translate(item.label)}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View style={styles.grid}>
              {visibleIds.map((id) => {
                const mode = WORLD_MODES[id];
                const palette = worldModePalettes[id];
                const selected = previewId === id;
                return (
                  <TouchableOpacity
                    key={id}
                    testID={'world-mode-' + id}
                    disabled={!hydrated || !userId || saving}
                    onPress={() => { dispatch(clearWorldModeError()); setRequestedPreviewId(id); }}
                    style={[styles.card, selected ? { borderWidth: 2, borderColor: scheme === 'dark' ? palette.accent : colors.textPrimary } : undefined]}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled: !hydrated || !userId || saving }}
                    accessibilityLabel={mode.label + ', ' + mode.subtitle + (selectedId === id ? ', currently active' : '')}
                    accessibilityHint={translate("Preview this World Mode. Does not change your preference.")}
                  >
                    <WorldBackdrop id={id} radius={radius.lg} />
                    <View style={styles.cardSymbol}><WorldIcon id={id} size={32} /></View>
                    <Text style={styles.cardName}>{translate(mode.label)}</Text>
                    <Text style={styles.cardSubtitle}>{translate(mode.subtitle)}</Text>
                    <Text style={styles.tag}>{selectedId === id ? translate("ACTIVE WORLD") : mode.category}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={[styles.preview, { borderColor: accent }]}>
              <WorldBackdrop id={previewId} radius={radius.xl} animated />
              <View style={styles.previewTop}>
                <Text style={[styles.eyebrow, { color: accent }]}>{translate("MODE PREVIEW")}</Text>
                {isActive ? <Text style={[styles.activeLabel, { color: accent }]}>{translate("● ACTIVE")}</Text> : null}
              </View>
              <Text style={styles.previewTitle}>{translate(preview.label)}</Text>
              <Text style={styles.previewBody}>{translate(preview.description)}</Text>
              {preview.highlights.map((highlight) => (
                <Text key={highlight} style={styles.bullet}>✦  {highlight}</Text>
              ))}
            </View>
          </>
        )}
        {!onComplete && !portal ? (
          <TouchableOpacity
            testID="world-fusion-open"
            accessibilityRole="button"
            accessibilityLabel={translate("Open World Fusion")}
            accessibilityState={{ disabled: !userId || !hydrated || saving }}
            onPress={() => navigation.navigate('WorldFusion')}
            disabled={!userId || !hydrated || saving}
            style={[styles.filter, { marginTop: spacing.xl, alignSelf: 'stretch' }]}
          >
            <Text style={styles.filterLabel}>{translate("Explore World Fusion · Combine two Worlds")}</Text>
          </TouchableOpacity>
        ) : null}
        <Text style={styles.hint}>{translate("Your World changes artwork and shortcuts on this device. Privacy and Premium settings stay the same.")}</Text>
      </ScrollView>
      <View style={styles.footer}>
        {onComplete ? (
          <TouchableOpacity
            testID="world-selection-skip"
            style={styles.skipAction}
            onPress={() => { void skipFirstRun(); }}
            disabled={saving || !hydrated || !userId}
            accessibilityRole="button"
            accessibilityLabel={translate("Skip world selection and continue with NEXUS")}
            accessibilityState={{ disabled: saving || !hydrated || !userId }}
          >
            <Text style={styles.skipText}>{translate("Skip for now · Continue with NEXUS")}</Text>
          </TouchableOpacity>
        ) : null}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <TouchableOpacity
          testID="world-mode-activate"
          onPress={() => { void activate(); }}
          disabled={saving || !hydrated || !userId || (!onComplete && isActive)}
          accessibilityRole="button"
          accessibilityState={{ disabled: saving || !hydrated || !userId || (!onComplete && isActive) }}
          style={[styles.cta, { backgroundColor: accent, opacity: saving || !hydrated || !userId || (!onComplete && isActive) ? 0.55 : 1 }]}
        >
          {saving ? <ActivityIndicator color={colors.bg} /> : (
            <Text style={styles.ctaText}>{!hydrated ? translate("Loading…") : onComplete && isActive ? translate('Enter') + ' ' + preview.label : isActive ? translate("Current World") : translate('Activate') + ' ' + preview.label}</Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}
