import { useLanguage } from '@/i18n/useLanguage';
import { WorldBackdrop, WorldIcon } from '@/features/worldModes/WorldArt';
import { WorldReveal } from '@/features/worldModes/WorldReveal';
import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useAppDispatch, useAppSelector } from '@/hooks/redux';
import { fontSize, radius, spacing, useAppTheme } from '@/theme';
import { worldModePalettes } from '@/theme/worldModePalettes';
import { activateWorldMode, clearWorldModeError } from '@/features/worldModes/worldModesSlice';
import { WORLD_MODES, WORLD_MODE_IDS, type WorldModeId } from '@/features/worldModes/worldModes';
import { resolveWorldMapContext } from '@/features/worldModes/worldMapContext';

type SelectorProps = Readonly<{ onOpenFusion?: () => void }>;

export function MapWorldSelector(props: SelectorProps): React.JSX.Element | null {
  const userId = useAppSelector((state) => state.auth.user?.id ?? null);
  const ready = useAppSelector(({ worldModes }) => worldModes.hydrated && worldModes.ownerId === userId);
  if (!userId || !ready) return null;

  return <AccountWorldSelector key={userId} userId={userId} {...props} />;
}

function AccountWorldSelector({ userId, onOpenFusion }: SelectorProps & Readonly<{ userId: string }>): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const dispatch = useAppDispatch();
  const { selectedId, saving, error } = useAppSelector((state) => state.worldModes);
  const [previewId, setPreviewId] = useState<WorldModeId | null>(null);
  const list = React.useRef<ScrollView>(null);
  const candidate = previewId ?? selectedId;
  const changed = candidate !== selectedId;
  const discovery = useAppSelector(({ worldFusion }) =>
    worldFusion.ownerId === userId && worldFusion.hydrated ? worldFusion.discoveryWorld : null,
  );
  const secondary = discovery === candidate ? null : discovery;
  const mapContext = resolveWorldMapContext(secondary ?? candidate);
  const close = () => {
    if (!saving) setPreviewId(null);
  };
  const preview = (id: WorldModeId) => {
    if (error) dispatch(clearWorldModeError());
    setPreviewId(id);
    list.current?.scrollTo({ y: 0, animated: false });
  };
  const discoveryPreset = mapContext.discoveryPreset;
  const suggestedActions = mapContext.actions;

  const apply = async (): Promise<void> => {
    if (saving || !changed) return;
    try {
      await dispatch(activateWorldMode({ userId, id: candidate })).unwrap();
      setPreviewId(null);
    } catch {
      // Redux error state is surfaced in the modal.
    }
  };

  return (
    <>
      <Pressable
        testID="map-world-selector-open"
        onPress={() => { dispatch(clearWorldModeError()); setPreviewId(selectedId); }}
        style={({ pressed }) => [styles.trigger, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={'World context, ' + WORLD_MODES[selectedId].label}
        accessibilityHint={translate("Choose a different World context")}
      >
        <WorldReveal identity={selectedId + (discovery ?? '')}>
          <WorldIcon id={selectedId} size={19} />
        </WorldReveal>
        <Text style={styles.triggerLabel}>{discovery && discovery !== selectedId ? translate("Fusion") : translate("World")}</Text>
        <Icon name="chevron-down" size={16} color={colors.textSecondary} />
      </Pressable>
      <Modal visible={previewId !== null} transparent animationType="fade" onRequestClose={close}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <View style={styles.header}>
              <View style={styles.copy}>
                <Text style={styles.title}>{translate("World context")}</Text>
                <Text style={styles.subtitle}>{translate("Tap a World to preview it. Your privacy and filters stay the same.")}</Text>
              </View>
              <Pressable onPress={close} disabled={saving} style={styles.close} accessibilityRole="button" accessibilityLabel={translate("Close World selector")}>
                <Icon name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView ref={list} contentContainerStyle={styles.list}>
              {onOpenFusion && !changed ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={saving}
                  style={styles.fusion}
                  onPress={() => { close(); onOpenFusion(); }}
                >
                  <Text style={styles.worldName}>{discovery ? translate("Manage World Fusion") : translate("Combine two Worlds")}</Text>
                  <Icon name="chevron-right" size={18} color={colors.textSecondary} />
                </Pressable>
              ) : null}
              {secondary ? (
                <Text style={styles.contextActions}>
                  {WORLD_MODES[candidate].label} {translate("appearance +")} {WORLD_MODES[secondary].label} {translate("discovery")} </Text>
              ) : null}
              <View accessibilityLiveRegion="polite" testID="map-world-context-preview" style={styles.contextPreview} accessibilityLabel={
                WORLD_MODES[secondary ?? candidate].label + ', suggested map focus: ' + (discoveryPreset?.label ?? 'Shared NEXUS map') +
                (mapContext.spatialSuggestion ? ', suggested lens: ' + mapContext.spatialSuggestion.lens : '')
              }>
                <WorldBackdrop id={candidate} radius={radius.lg} compact animated />
                <Text style={styles.contextEyebrow}>{changed ? translate("PREVIEW") : translate("ACTIVE")} · {WORLD_MODES[secondary ?? candidate].label}</Text>
                <Text style={styles.contextLabel}>{translate(discoveryPreset?.label ?? 'Shared NEXUS map')}</Text>
                {mapContext.spatialSuggestion ? (
                  <Text style={styles.contextLens}>
                    {translate("Suggested lens:")} {mapContext.spatialSuggestion.lens === 'experiences' ? translate("Experiences") : translate("Opportunities")}
                  </Text>
                ) : null}
                {discoveryPreset?.emphasis.length ? (
                  <Text style={styles.contextEmphasis}>{discoveryPreset.emphasis.map(formatEmphasisLabel).map(translate).join(' · ')}</Text>
                ) : null}
                {suggestedActions.length > 0 ? (
                  <Text style={styles.contextActions}>
                    {translate("Suggested actions:")} {suggestedActions.map((action) => translate(action.label)).join(' · ')}
                  </Text>
                ) : (
                  <Text style={styles.contextActions}>{translate("Use the shared map controls for discovery")}</Text>
                )}
              </View>
              {WORLD_MODE_IDS.map((id) => {
                const world = WORLD_MODES[id];
                const palette = worldModePalettes[id];
                const active = selectedId === id;
                return (
                  <Pressable
                    key={id}
                    testID={'map-world-' + id}
                    onPress={() => { preview(id); }}
                    disabled={saving}
                    accessibilityRole="button"
                    accessibilityState={{ selected: candidate === id, disabled: saving }}
                    accessibilityLabel={world.label + ', ' + translate(world.subtitle) + (active ? ', ' + translate('Active') : '')}
                    style={({ pressed }) => [styles.worldRow, candidate === id ? { borderColor: palette.accent, backgroundColor: palette.glow } : undefined, pressed && styles.pressed]}
                  >
                    <View style={[styles.iconBox, { borderColor: palette.accent }]}>
                      <WorldIcon id={id} />
                    </View>
                    <View style={styles.copy}>
                      <Text style={styles.worldName}>{translate(world.label)}</Text>
                      <Text style={styles.worldSubtitle}>{translate(world.subtitle)}</Text>
                    </View>
                    {active ? <Icon name="check-circle" size={20} color={palette.accent} /> : <Icon name="chevron-right" size={18} color={colors.textTertiary} />}
                  </Pressable>
                );
              })}
              <Text style={styles.disclaimer}>{translate("These are suggestions only. Your map layers, filters, ranking, privacy, permissions and discovery access do not change automatically.")}</Text>
            </ScrollView>
            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
            {changed ? (
              <Pressable
                accessibilityRole="button"
                disabled={saving}
                onPress={() => { void apply(); }}
                style={({ pressed }) => [styles.apply, pressed && styles.pressed]}
              >
                <Text style={styles.worldName}>{saving ? translate("Saving…") : translate('Apply') + ' ' + WORLD_MODES[candidate].label}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>
    </>
  );
}

function formatEmphasisLabel(value: string): string {
  return value.replace(/-/g, ' ');
}

function createStyles(colors: ReturnType<typeof useAppTheme>['colors']) {
  return StyleSheet.create({
    trigger: { minWidth: 70, height: 44, paddingHorizontal: 9, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderDefault, backgroundColor: colors.surfacePrimary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
    triggerLabel: { color: colors.textPrimary, fontSize: fontSize.xs, fontWeight: '800' },
    pressed: { opacity: 0.72, transform: [{ scale: 0.97 }] },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.68)', justifyContent: 'center', padding: spacing.lg },
    sheet: { maxHeight: '88%', borderRadius: radius.xl, borderWidth: 1, borderColor: colors.borderStrong, padding: spacing.lg, backgroundColor: colors.surfacePrimary },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
    title: { color: colors.textPrimary, fontSize: fontSize.lg, fontWeight: '800' },
    subtitle: { color: colors.textSecondary, fontSize: fontSize.sm, marginTop: 4, lineHeight: 18 },
    close: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    contextPreview: { borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderDefault, backgroundColor: colors.surfaceSecondary, padding: spacing.md, marginBottom: spacing.sm, gap: 4 },
    contextEyebrow: { color: colors.textTertiary, fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
    contextLabel: { color: colors.textPrimary, fontSize: fontSize.md, fontWeight: '800' },
    contextLens: { color: colors.discovery, fontSize: fontSize.xs, fontWeight: '700' },
    contextEmphasis: { color: colors.textSecondary, fontSize: fontSize.xs, lineHeight: 16 },
    contextActions: { color: colors.textSecondary, fontSize: fontSize.xs, lineHeight: 16 },
    fusion: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    apply: { minHeight: 48, marginTop: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surfaceSecondary },
    list: { gap: spacing.sm, paddingVertical: spacing.xs },
    worldRow: { minHeight: 68, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderDefault, padding: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    iconBox: { width: 44, height: 44, borderRadius: radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
    copy: { flex: 1 },
    worldName: { color: colors.textPrimary, fontSize: fontSize.md, fontWeight: '800' },
    worldSubtitle: { color: colors.textSecondary, fontSize: fontSize.xs, marginTop: 3 },
    error: { color: colors.danger, fontSize: fontSize.sm, marginTop: spacing.sm },
    disclaimer: { color: colors.textTertiary, fontSize: fontSize.xs, lineHeight: 17, marginTop: spacing.md },
  });
}
