import { useLanguage } from '@/i18n/useLanguage';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Svg, { Circle, Path } from 'react-native-svg';

import { NEXA_MAIN_TAB_ORDER, NEXA_TAB_VISUALS, type NexaMainTab } from '@/navigation/nexaTabIdentity';
import { useAppTheme } from '@/theme';
import { worldModePalettes } from '@/theme/worldModePalettes';
import { phaseAt, worldCartography, worldHomes, type DayPhase } from './livingWorld';
import { WorldBackdrop, WorldIcon } from './WorldArt';
import { WorldReveal } from './WorldReveal';
import { WORLD_MODES, type WorldModeId } from './worldModes';
import { resolveWorldSearchPlaceholder } from './worldSearchPlaceholder';

type Props = Readonly<{ appearance: WorldModeId; discovery: WorldModeId | null }>;

const phases: readonly DayPhase[] = ['Dawn', 'Day', 'Dusk', 'Night'];

const samples: Record<NexaMainTab, string> = {
  Map: 'Trending nearby',
  Experiences: 'Open-air cinema',
  Opportunities: 'Weekend craft market',
  Connections: 'Friends and conversations',
  Identity: 'Your World',
};

function SampleMap({ tab, appearance, phase }: Readonly<{ tab: NexaMainTab; appearance: WorldModeId; phase: DayPhase }>) {
  const { colors, scheme } = useAppTheme();
  const palette = scheme === 'dark' ? worldCartography(appearance, phase) : null;
  const x = tab === 'Experiences' ? 100 : tab === 'Opportunities' ? 220 : 155;
  return (
    <Svg height={80} width="100%" viewBox="0 0 320 80" accessible={false}>
      <Path d="M0 65L86 16L160 52L230 10L320 60 M30 0L114 80 M116 0L45 80 M250 0L310 80 M220 80L177 0"
        fill="none" stroke={palette?.road ?? colors.borderStrong} strokeWidth={4} />
      <Path d="M0 18Q90 90 170 39T320 24" fill="none" stroke={palette?.water ?? colors.discovery} strokeWidth={6} opacity={palette ? 1 : 0.28} />
      <Circle cx={x} cy={38} r={17} fill={colors.discovery} opacity={0.2} />
      <Circle cx={x} cy={38} r={8} fill={colors.discovery} stroke={colors.surfacePrimary} strokeWidth={3} />
    </Svg>
  );
}

/** Local, interactive facsimile. Never mounts a live screen or changes a map store. */
export function WorldPortalPreview({ appearance, discovery }: Props) {
  const { t: translate } = useLanguage();
  const [phase, setPhase] = useState(() => phaseAt(new Date().getHours()));
  const [tab, setTab] = useState<NexaMainTab>('Map');
  const { colors, scheme } = useAppTheme();
  const accent = scheme === 'dark' ? worldModePalettes[appearance].accent : colors.textPrimary;
  const lens = tab === 'Experiences' ? 'experiences' : tab === 'Opportunities' ? 'opportunities' : 'map';
  const world = WORLD_MODES[appearance];
  const focus = discovery ?? appearance;
  const spatial = tab !== 'Identity' && tab !== 'Connections';
  const caption = spatial ? resolveWorldSearchPlaceholder(focus, lens) : WORLD_MODES[focus].subtitle;

  return (
    <View style={[styles.shell, { borderColor: colors.borderDefault, backgroundColor: colors.surfacePrimary }]}>
      <Text style={[styles.note, { color: colors.textSecondary }]}>{translate("INTERACTIVE PREVIEW · SAMPLE DATA")}</Text>
      <View style={styles.tabs}>
        {phases.map(period => (
          <Pressable key={period} accessibilityRole="button" accessibilityState={{ selected: phase === period }}
            accessibilityLabel={'Preview ' + period} onPress={() => setPhase(period)}
            style={[styles.tab, { borderTopColor: period === phase ? accent : 'transparent' }]}>
            <Text style={{ color: period === phase ? accent : colors.textSecondary }}>{period}</Text>
          </Pressable>
        ))}
      </View>
      <WorldReveal identity={appearance + tab + phase}>
        <View style={styles.scene}>
          <WorldBackdrop id={appearance} radius={14} compact phase={phase} />
          <View style={styles.row}>
            <WorldIcon id={appearance} />
            <Text style={[styles.title, { color: colors.textPrimary }]}>{tab}</Text>
          </View>
          <Text style={{ color: colors.textSecondary }}>{caption}</Text>
          {spatial ? <SampleMap tab={tab} appearance={appearance} phase={phase} /> : (
            <View style={styles.row}>
              <Icon name={NEXA_TAB_VISUALS[tab].icon} size={40} color={accent} />
              <Text style={[styles.title, { color: accent }]}>{translate(world.label)}</Text>
            </View>
          )}
          <Text style={{ color: colors.textPrimary }}>{tab === 'Map' ? worldHomes[appearance].title : samples[tab]}</Text>
        </View>
      </WorldReveal>
      <View style={styles.tabs} accessibilityRole="tablist">
        {NEXA_MAIN_TAB_ORDER.map(name => {
          const selected = tab === name;
          const visual = NEXA_TAB_VISUALS[name];
          return (
            <Pressable key={name} accessibilityRole="tab" accessibilityState={{ selected }}
              accessibilityLabel={'Preview ' + name} onPress={() => setTab(name)}
              style={[styles.tab, { borderTopColor: selected ? accent : 'transparent' }]}>
              <Icon name={selected ? visual.activeIcon : visual.icon} size={22}
                color={selected ? accent : colors.textSecondary} />
            </Pressable>
          );
        })}
      </View>
      {discovery && discovery !== appearance ? (
        <Text style={{ color: colors.textSecondary }}>{translate("Discovery ·")} {WORLD_MODES[discovery].label}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { width: '100%', borderRadius: 20, borderWidth: 1, padding: 10, marginTop: 12, gap: 8 },
  note: { fontSize: 10, fontWeight: '700', letterSpacing: 1, margin: 4 },
  scene: { minHeight: 180, padding: 14, gap: 10, justifyContent: 'space-between' },
  title: { fontSize: 17, fontWeight: '800', flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tabs: { flexDirection: 'row', flexWrap: 'wrap' },
  tab: { flex: 1, minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', borderTopWidth: 2 },
});
