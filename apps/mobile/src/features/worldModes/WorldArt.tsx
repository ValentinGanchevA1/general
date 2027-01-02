import React, { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { useAppTheme } from '@/theme';
import { worldModePalettes } from '@/theme/worldModePalettes';
import { WorldReveal } from './WorldReveal';
import { skies, type DayPhase } from './livingWorld';
import { worldArtwork } from './worldArtwork';
import type { WorldModeId } from './worldModes';

type Props = Readonly<{ id: WorldModeId }>;

export function WorldIcon({ id, size = 24 }: Props & Readonly<{ size?: number }>): React.JSX.Element {
  const { scheme, colors } = useAppTheme();
  return (
    <Icon name={worldArtwork[id].icon} size={size} accessible={false}
      color={scheme === 'dark' ? worldModePalettes[id].accent : colors.textPrimary} />
  );
}

/** Decoration only. Keep the parent surface, hit targets and reading order intact. */
export function WorldBackdrop({ id, radius = 0, compact = false, animated = false, phase }: Props & Readonly<{
  radius?: number; compact?: boolean; animated?: boolean; phase?: DayPhase;
}>): React.JSX.Element {
  const key = 'world-' + useId().replaceAll(':', '');
  const { colors, scheme } = useAppTheme();
  const dark = scheme === 'dark';
  const art = worldArtwork[id];
  const palette = worldModePalettes[id];
  const line = dark ? palette.accent : colors.textSecondary;
  const horizon = phase && dark ? skies[phase].tint : line;
  const detail = dark ? palette.secondary : colors.textPrimary;

  const artwork = (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      testID={'world-art-' + id}
      style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
      <Svg width="100%" height="100%" accessible={false}>
        <Defs>
          <LinearGradient id={key} x1="0%" y1="100%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor={dark ? art.ink : colors.surfaceSecondary} stopOpacity={0.85} />
            <Stop offset="60%" stopColor={dark ? art.ink : colors.surfaceSecondary} stopOpacity={0.46} />
            <Stop offset="100%" stopColor={horizon} stopOpacity={dark ? 0.26 : 0.09} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={'url(#' + key + ')'} />
      </Svg>
      <View style={[StyleSheet.absoluteFill, { left: compact ? '60%' : '24%' }]}>
        <Svg width="100%" height="100%" viewBox="0 0 160 120" preserveAspectRatio="xMaxYMid meet"
          accessible={false} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <Path d={art.lines} stroke={line} strokeWidth={1.4} opacity={dark ? 0.22 : 0.09} />
          <Path d={art.highlight} stroke={detail} strokeWidth={2.5} opacity={dark ? 0.34 : 0.12} />
        </Svg>
      </View>
    </View>
  );
  return animated ? <WorldReveal identity={id} backdrop>{artwork}</WorldReveal> : artwork;
}
