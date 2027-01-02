import { useLanguage } from '@/i18n/useLanguage';
import { WorldBackdrop, WorldIcon } from '@/features/worldModes/WorldArt';
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useStore } from 'react-redux';
import type { RootState } from '@/store';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { ScreenHeader } from '@/components/ScreenHeader';
import { nexaSpatialLensStore } from '@/features/map/nexaSpatialLens.store';
import { nexaMapFilterIntentStore } from '@/features/map/nexaMapFilterIntent.store';
import { navigationRef } from '@/navigation/navigationRef';
import { useAppDispatch, useAppSelector } from '@/hooks/redux';
import { useAppTheme, type ThemeColors } from '@/theme';
import { worldModePalettes } from '@/theme/worldModePalettes';

import {
  createWorldFusionPreference,
  resolveWorldFusionPreview,
} from './worldFusion';
import {
  clearWorldFusionError,
  hydrateWorldFusion,
  saveWorldFusion,
} from './worldFusionSlice';
import {
  WORLD_MODES,
  WORLD_MODE_IDS,
  type WorldModeId,
} from './worldModes';
import { hydrateWorldMode } from './worldModesSlice';


function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    content: { padding: 20, gap: 16, paddingBottom: 36 },
    eyebrow: {
      color: colors.textSecondary,
      fontSize: 11,
      fontWeight: '800',
      letterSpacing: 1.3,
    },
    heading: { color: colors.textPrimary, fontSize: 27, fontWeight: '800', lineHeight: 34 },
    body: { color: colors.textSecondary, fontSize: 14, lineHeight: 21 },
    card: {
      backgroundColor: colors.surfaceSecondary,
      borderColor: colors.borderSubtle,
      borderWidth: 1,
      borderRadius: 18,
      padding: 16,
      gap: 9,
    },
    pairRow: { flexDirection: 'row', gap: 12, alignItems: 'stretch' },
    worldCard: {
      flex: 1,
      minWidth: 0,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.borderDefault,
      padding: 12,
      gap: 7,
    },
    worldLabel: { fontSize: 13, fontWeight: '800', color: colors.textPrimary },
    worldRole: { fontSize: 11, color: colors.textSecondary, lineHeight: 16 },
    sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.textPrimary },
    options: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    option: {
      width: '47%',
      minHeight: 76,
      padding: 12,
      borderRadius: 14,
      backgroundColor: colors.surfacePrimary,
      borderWidth: 1,
      borderColor: colors.borderDefault,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    optionName: { flex: 1, color: colors.textPrimary, fontSize: 13, fontWeight: '700' },
    activeStatus: { color: colors.textPrimary, fontSize: 13, fontWeight: '700' },
    detail: { color: colors.textSecondary, lineHeight: 20, fontSize: 13 },
    labelRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    previewLine: {
      borderLeftWidth: 3,
      paddingLeft: 12,
      paddingVertical: 4,
      marginTop: 6,
    },
    footer: {
      backgroundColor: colors.bg,
      borderTopWidth: 1,
      borderTopColor: colors.borderSubtle,
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 22,
      gap: 10,
    },
    primaryButton: {
      backgroundColor: colors.actionPrimary,
      borderRadius: 14,
      minHeight: 52,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 9,
      paddingHorizontal: 16,
    },
    primaryText: { color: colors.onPrimary, fontWeight: '800', fontSize: 15 },
    secondaryButton: {
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.borderDefault,
    },
    secondaryText: { fontSize: 14, color: colors.textPrimary, fontWeight: '700' },
    error: { color: colors.danger, fontSize: 13, lineHeight: 19 },
    hint: { fontSize: 12, color: colors.textTertiary, lineHeight: 18, textAlign: 'center' },
  });
}

type FusionDraft = { ownerId: string; discoveryWorld: WorldModeId | null } | null;
type FusionStyles = ReturnType<typeof createStyles>;
type FusionLens = ReturnType<typeof nexaSpatialLensStore.getSnapshot>;
type MapIntent = ReturnType<typeof nexaMapFilterIntentStore.getSnapshot>;

function resolveCandidate(
  fusionReady: boolean, draft: FusionDraft, userId: string | null,
  savedWorld: WorldModeId | null,
): WorldModeId | null {
  if (!fusionReady) return null;
  if (draft?.ownerId === userId) return draft.discoveryWorld;
  return savedWorld;
}

function buildFusionModel(
  userId: string | null, primary: RootState['worldModes'], fusion: RootState['worldFusion'],
  draft: FusionDraft, currentLens: FusionLens, mapIntent: MapIntent,
) {
  const primaryReady = userId != null && primary.ownerId === userId && primary.hydrated;
  const ownsFusion = userId != null && fusion.ownerId === userId;
  const fusionReady = ownsFusion && fusion.hydrated;
  const canRetryHydration = ownsFusion && !fusion.hydrated &&
    fusion.hydrationRequestId === null && !fusion.saving && fusion.error != null;
  const ready = primaryReady && fusionReady && !primary.saving;
  const candidate = resolveCandidate(fusionReady, draft, userId, fusion.discoveryWorld);
  const appearanceWorld = primaryReady ? primary.selectedId : 'nexus';
  const preference = createWorldFusionPreference(appearanceWorld, candidate);
  const preview = resolveWorldFusionPreview(preference, {
    currentLens,
    // Manual filters are summarized by the existing MapScreen without
    // exposing location or search contents. Unknown = fail closed.
    hasExplicitMapFilters: !mapIntent.known || mapIntent.hasExplicitFilters,
  });
  const appearancePalette = preview.appearance;
  const secondary = preference.discoveryWorld;
  const discoveryPalette = secondary == null ? null : worldModePalettes[secondary];
  const activeSecondary = fusionReady
    ? createWorldFusionPreference(appearanceWorld, fusion.discoveryWorld).discoveryWorld
    : null;
  const unchanged = secondary === activeSecondary;
  const saving = fusion.saving;
  const canApply = ready && secondary !== null && !unchanged && !saving;
  const canRemove = ready && fusion.discoveryWorld !== null && !saving;
  const canOpenLens = ready && !saving && unchanged && secondary !== null &&
    preview.canOfferLensChange && navigationRef.isReady();
  return {
    appearanceWorld, appearancePalette, secondary, discoveryPalette, activeSecondary,
    ready, fusionReady, unchanged, saving, canApply, canRemove, canOpenLens, canRetryHydration,
    preview, currentLens, mapIntent, fusion,
  };
}

type FusionModel = ReturnType<typeof buildFusionModel>;

function hasCurrentSavedFusion(state: RootState, userId: string, secondary: WorldModeId): boolean {
  const { auth, worldModes, worldFusion } = state;
  return auth.user?.id === userId &&
    worldModes.ownerId === userId && worldModes.hydrated && !worldModes.saving &&
    worldFusion.ownerId === userId && worldFusion.hydrated &&
    !worldFusion.saving && worldFusion.discoveryWorld === secondary;
}

function tryOpenSavedLens(
  getState: () => RootState, userId: string | null, secondary: WorldModeId | null,
): void {
  if (userId == null || secondary == null || !navigationRef.isReady()) return;
  const freshState = getState();
  if (!hasCurrentSavedFusion(freshState, userId, secondary)) return;
  const freshIntent = nexaMapFilterIntentStore.getSnapshot();
  const next = resolveWorldFusionPreview(
    createWorldFusionPreference(freshState.worldModes.selectedId, secondary),
    {
      currentLens: nexaSpatialLensStore.getSnapshot(),
      hasExplicitMapFilters: !freshIntent.known || freshIntent.hasExplicitFilters,
    },
  );
  if (!next.canOfferLensChange || next.suggestedLens == null) return;
  const originalLens = nexaSpatialLensStore.getSnapshot();
  try {
    nexaSpatialLensStore.set(next.suggestedLens);
    // Navigate into the existing Main/Map instance; no new map renderer.
    navigationRef.navigate('Main', { screen: 'Map' });
  } catch {
    nexaSpatialLensStore.set(originalLens);
    // No forced map state change if the navigation could not complete.
  }
}

function createFusionActions(
  model: FusionModel, userId: string | null, dispatch: ReturnType<typeof useAppDispatch>,
  setDraft: React.Dispatch<React.SetStateAction<FusionDraft>>, getState: () => RootState,
) {
  const { ready, saving, canApply, canRemove, secondary, fusion } = model;
  const selectWorld = (id: WorldModeId): void => {
    if (!ready || saving) return;
    dispatch(clearWorldFusionError());
    if (userId != null) setDraft({ ownerId: userId, discoveryWorld: id });
  };

  const apply = async (): Promise<void> => {
    if (!canApply || userId == null || secondary == null) return;
    try {
      await dispatch(saveWorldFusion({ userId, discoveryWorld: secondary })).unwrap();
    } catch {
      // Redux state contains the error; the last confirmed Fusion remains active.
    }
  };

  const remove = async (): Promise<void> => {
    if (!canRemove || userId == null) return;
    try {
      await dispatch(saveWorldFusion({ userId, discoveryWorld: null })).unwrap();
      setDraft({ ownerId: userId, discoveryWorld: null });
    } catch {
      // Do not claim removal when local persistence failed.
    }
  };

  const openSuggestedLens = (): void => {
    // Recheck the live account, saved preference, map intent and navigation at the press.
    if (!ready || saving || secondary !== fusion.discoveryWorld) return;
    tryOpenSavedLens(getState, userId, secondary);
  };
  const retryHydration = (): void => {
    if (userId == null) return;
    const state = getState();
    const current = state.worldFusion;
    if (state.auth.user?.id !== userId || current.ownerId !== userId ||
        current.hydrated || current.hydrationRequestId !== null ||
        current.saving || current.error == null) return;
    void dispatch(hydrateWorldFusion(userId));
  };
  return { selectWorld, apply, remove, openSuggestedLens, retryHydration };
}

function useFusionController() {
  const dispatch = useAppDispatch();
  const reduxStore = useStore<RootState>();
  const userId = useAppSelector((state) => state.auth.user?.id ?? null);
  const primary = useAppSelector((state) => state.worldModes);
  const fusion = useAppSelector((state) => state.worldFusion);
  const currentLens = useSyncExternalStore(
    nexaSpatialLensStore.subscribe,
    nexaSpatialLensStore.getSnapshot,
  );
  const mapIntent = useSyncExternalStore(
    nexaMapFilterIntentStore.subscribe,
    nexaMapFilterIntentStore.getSnapshot,
  );

  // Keep an unsaved preview locally, scoped to its owner. A different account
  // can never see a previous account's unconfirmed selection.
  const [draft, setDraft] = useState<FusionDraft>(null);
  useEffect(() => {
    if (userId == null) return;
    void dispatch(hydrateWorldMode(userId));
    void dispatch(hydrateWorldFusion(userId));
  }, [dispatch, userId]);
  const model = buildFusionModel(userId, primary, fusion, draft, currentLens, mapIntent);
  const actions = createFusionActions(model, userId, dispatch, setDraft, () => reduxStore.getState());
  return { model, actions };
}

type FusionActions = ReturnType<typeof createFusionActions>;
type FusionSectionProps = Readonly<{ model: FusionModel; styles: FusionStyles; colors: ThemeColors }>;

function savedFusionLabel(model: FusionModel): string {
  const { fusionReady, activeSecondary, appearanceWorld } = model;
  if (model.canRetryHydration) return 'Saved Fusion unavailable';
  if (!fusionReady) return 'Loading your saved Fusion…';
  if (activeSecondary == null) return 'No Fusion currently active';
  return `Saved: ${WORLD_MODES[appearanceWorld].label} + ${WORLD_MODES[activeSecondary].label}`;
}

function lensLabel(lens: NonNullable<FusionModel['preview']['suggestedLens']>): string {
  return lens === 'experiences' ? 'Experiences' : 'Opportunities';
}

function suggestedLensCopy(lens: FusionModel['preview']['suggestedLens']): string {
  if (lens == null) return 'No automated discovery lens is implemented for this World.';
  return `Suggested existing lens: ${lensLabel(lens)}. The map will not switch automatically.`;
}

function lensBlockedMessage(mapIntent: MapIntent, currentLens: FusionLens): string | null {
  if (!mapIntent.known) return 'Open the Map once to verify your manual filter settings before switching lenses.';
  if (mapIntent.hasExplicitFilters) return 'Manual map filters are active. Review or clear them on Map before using this shortcut.';
  if (currentLens !== 'map') return 'Your selected map lens has priority. Return to Map first to use this shortcut.';
  return null;
}

function applyButtonLabel(model: FusionModel): string {
  if (model.canRetryHydration) return 'Load saved Fusion first';
  if (!model.ready) return 'Loading Fusion…';
  if (model.unchanged && model.secondary !== null) return 'Fusion saved';
  return 'Apply Fusion';
}

function FusionPair({ model, styles, colors }: FusionSectionProps): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { appearanceWorld, appearancePalette, secondary, discoveryPalette } = model;
  return (
    <View style={styles.card}>
      <Text style={styles.eyebrow}>{translate("YOUR FUSION")}</Text>
      <View style={styles.pairRow}>
        <View
          style={[styles.worldCard, { borderColor: appearancePalette.accent }]}
          testID="fusion-appearance-world"
        >
          <WorldBackdrop id={appearanceWorld} radius={14} />
          <WorldIcon id={appearanceWorld} size={28} />
          <Text style={styles.worldLabel}>{WORLD_MODES[appearanceWorld].label}</Text>
          <Text style={styles.worldRole}>{translate("A · Appearance")}</Text>
        </View>
        <View
          style={[
            styles.worldCard,
            { borderColor: discoveryPalette?.accent ?? colors.borderDefault },
          ]}
          testID="fusion-discovery-world"
        >
          {secondary ? (
            <>
              <WorldBackdrop id={secondary} radius={14} animated />
              <WorldIcon id={secondary} size={28} />
            </>
          ) : <Icon name="plus" size={28} color={colors.textSecondary} />}
          <Text style={styles.worldLabel}>
            {secondary == null ? translate("Choose World B") : WORLD_MODES[secondary].label}
          </Text>
          <Text style={styles.worldRole}>{translate("B · Discovery idea")}</Text>
        </View>
      </View>
      <Text style={styles.detail} testID="fusion-saved-state">
        {translate(savedFusionLabel(model))}
      </Text>
    </View>
  );
}

function FusionOptions({ model, styles, colors, selectWorld }: FusionSectionProps & Pick<FusionActions, 'selectWorld'>): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { appearanceWorld, secondary, ready, saving } = model;
  return (
    <>
      <Text style={styles.sectionTitle} accessibilityRole="header">{translate("Choose your second World")}</Text>
      <View style={styles.options} testID="fusion-world-options">
        {WORLD_MODE_IDS.filter((id) => id !== appearanceWorld).map((id) => {
          const selected = secondary === id;
          const palette = worldModePalettes[id];
          return (
            <TouchableOpacity
              key={id}
              onPress={() => selectWorld(id)}
              disabled={!ready || saving}
              testID={`fusion-option-${id}`}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: !ready || saving }}
              accessibilityLabel={`Preview ${WORLD_MODES[id].label} as discovery World`}
              accessibilityHint={translate("Previews only. Does not change settings until Apply Fusion.")}
              style={[
                styles.option,
                selected
                  ? { borderColor: palette.accent, backgroundColor: palette.glow }
                  : undefined,
              ]}
            >
              <WorldIcon id={id} />
              <Text style={styles.optionName}>{WORLD_MODES[id].label}</Text>
              {selected ? <Icon name="check-circle" size={18} color={colors.textPrimary} /> : null}
            </TouchableOpacity>
          );
        })}
      </View>
    </>
  );
}

function FusionPreview({ model, styles, colors }: FusionSectionProps): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { appearanceWorld, appearancePalette, secondary, discoveryPalette, preview } = model;
  return (
    <View style={styles.card} testID="fusion-preview">
      <View style={styles.labelRow}>
        <Icon name="layers-triple-outline" size={20} color={appearancePalette.accent} />
        <Text style={styles.sectionTitle}>{translate("Fusion preview")}</Text>
      </View>
      <View style={[styles.previewLine, { borderLeftColor: appearancePalette.accent }]}>
        <Text style={styles.activeStatus}>
          {WORLD_MODES[appearanceWorld].label} {translate("appearance")} </Text>
        <Text style={styles.detail}>{translate("Your World sets map accents in dark mode. Trust badges and your app theme stay the same.")}</Text>
      </View>
      <View style={[
        styles.previewLine,
        { borderLeftColor: discoveryPalette?.accent ?? colors.borderDefault },
      ]}>
        <Text style={styles.activeStatus}>
          {secondary == null
            ? translate("No discovery World selected")
            : `${WORLD_MODES[secondary].label} discovery inspiration`}
        </Text>
        {secondary ? <Text style={styles.detail}>{translate(WORLD_MODES[secondary].description)}</Text> : null}
        <Text style={styles.detail} testID="fusion-lens-suggestion">
          {translate(suggestedLensCopy(preview.suggestedLens))}
        </Text>
      </View>
      <Text style={styles.hint}>
        {translate("Preview only: no live map data, new permissions, automatic RSVP, or hidden profiling.")} </Text>
    </View>
  );
}

function FusionLensShortcut({ model, styles, openSuggestedLens }: Omit<FusionSectionProps, 'colors'> & Pick<FusionActions, 'openSuggestedLens'>): React.JSX.Element | null {
  const { t: translate } = useLanguage();
  const { ready, unchanged, secondary, preview, canOpenLens, mapIntent, currentLens } = model;
  const suggestedLens = preview.suggestedLens;
  if (!ready || !unchanged || secondary == null || suggestedLens == null) return null;
  const blockedMessage = lensBlockedMessage(mapIntent, currentLens);
  return (
    <View style={{ gap: 6 }}>
      <TouchableOpacity
        testID="fusion-open-lens"
        accessibilityRole="button"
        accessibilityLabel={`Open ${lensLabel(suggestedLens)} on the existing map`}
        accessibilityHint={translate("Explicitly switches the map lens. Does not change location permissions or saved filters.")}
        accessibilityState={{ disabled: !canOpenLens }}
        disabled={!canOpenLens}
        onPress={openSuggestedLens}
        style={[styles.secondaryButton, { opacity: canOpenLens ? 1 : 0.5 }]}
      >
        <Text style={styles.secondaryText}>
          {`Open ${lensLabel(suggestedLens)} lens`}
        </Text>
      </TouchableOpacity>
      {blockedMessage != null ? (
        <Text testID="fusion-lens-blocked" style={styles.hint}>{translate(blockedMessage)}</Text>
      ) : null}
    </View>
  );
}

function FusionFooter({ model, styles, colors, apply, remove, retryHydration }: FusionSectionProps & Pick<FusionActions, 'apply' | 'remove' | 'retryHydration'>): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { fusion, saving, canApply, canRemove, fusionReady, canRetryHydration } = model;
  return (
    <View style={styles.footer}>
      {(fusionReady || canRetryHydration) && fusion.error != null ? (
        <Text accessibilityRole="alert" style={styles.error} testID="fusion-error">
          {fusion.error}
        </Text>
      ) : null}
      {canRetryHydration ? (
        <TouchableOpacity
          onPress={retryHydration}
          accessibilityRole="button"
          accessibilityLabel={translate("Retry loading saved Fusion")}
          style={styles.secondaryButton}
          testID="fusion-retry-hydration"
        >
          <Text style={styles.secondaryText}>{translate("Retry")}</Text>
        </TouchableOpacity>
      ) : null}
      <TouchableOpacity
        onPress={() => { void apply(); }}
        disabled={!canApply}
        accessibilityRole="button"
        accessibilityState={{ disabled: !canApply }}
        accessibilityHint={translate("Stores your choice on this device for your account. Does not change the active map.")}
        style={[styles.primaryButton, { opacity: canApply ? 1 : 0.5 }]}
        testID="fusion-apply"
      >
        {saving ? <ActivityIndicator color={colors.onPrimary} /> : (
          <>
            <Icon name="check-circle-outline" size={19} color={colors.onPrimary} />
            <Text style={styles.primaryText}>
              {translate(applyButtonLabel(model))}
            </Text>
          </>
        )}
      </TouchableOpacity>
      {fusion.discoveryWorld != null && fusionReady ? (
        <TouchableOpacity
          onPress={() => { void remove(); }}
          disabled={!canRemove}
          accessibilityRole="button"
          accessibilityState={{ disabled: !canRemove }}
          accessibilityLabel={translate("Remove saved World Fusion")}
          style={[styles.secondaryButton, { opacity: canRemove ? 1 : 0.5 }]}
          testID="fusion-remove"
        >
          <Text style={styles.secondaryText}>{translate("Remove Fusion")}</Text>
        </TouchableOpacity>
      ) : null}
      <Text style={styles.hint}>
        {translate("Your identity, friends, location visibility and manual map filters stay unchanged.")} </Text>
    </View>
  );
}

export function WorldFusionScreen(): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { model, actions } = useFusionController();

  return (
    <View style={styles.root}>
      <ScreenHeader title={translate("World Fusion")} bordered />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        testID="world-fusion-scroll"
      >
        <Text style={styles.eyebrow}>{translate("NEXUS / WORLDS 2.0")}</Text>
        <Text style={styles.heading} accessibilityRole="header">{translate("Combine two worlds.")}</Text>
        <Text style={styles.body}>
          {translate("Keep your active World for appearance. Choose a second World to inspire discovery — without changing your map filters or privacy settings.")} </Text>
        <FusionPair model={model} styles={styles} colors={colors} />
        <FusionOptions model={model} styles={styles} colors={colors} selectWorld={actions.selectWorld} />
        <FusionPreview model={model} styles={styles} colors={colors} />
        <FusionLensShortcut model={model} styles={styles} openSuggestedLens={actions.openSuggestedLens} />
      </ScrollView>
      <FusionFooter model={model} styles={styles} colors={colors} apply={actions.apply} remove={actions.remove} retryHydration={actions.retryHydration} />
    </View>
  );
}
