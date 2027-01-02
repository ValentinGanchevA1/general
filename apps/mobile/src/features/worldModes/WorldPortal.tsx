import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNexaReducedMotion } from '@/motion/useNexaReducedMotion';
import { useAppTheme } from '@/theme';
import { worldModePalettes } from '@/theme/worldModePalettes';
import { WORLD_MODES, WORLD_MODE_IDS, type WorldModeId } from './worldModes';
import { WorldBackdrop, WorldIcon } from './WorldArt';
import { WorldPortalPreview } from './WorldPortalPreview';

type Props = Readonly<{
  id: WorldModeId;
  discovery: WorldModeId | null;
  disabled: boolean;
  onSelect: (id: WorldModeId) => void;
}>;

const target = 44;

// Move the highlight, never the buttons under a user's finger.
function OrbitIndicator({ index, color }: Readonly<{ index: number; color: string }>) {
  const step = 360 / WORLD_MODE_IDS.length;
  const reduced = useNexaReducedMotion();
  const destination = useRef(index * step);
  const [angle] = useState(() => new Animated.Value(index * step));
  useEffect(() => {
    const delta = index * step - destination.current;
    destination.current += delta - Math.round(delta / 360) * 360;
    if (reduced) {
      angle.setValue(destination.current);
      return;
    }
    const turn = Animated.timing(angle, {
      toValue: destination.current, duration: 360, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    turn.start();
    return () => turn.stop();
  }, [index, angle, reduced, step]);

  const rotate = angle.interpolate({ inputRange: [0, 360], outputRange: ['0deg', '360deg'], extrapolate: 'extend' });
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center, { transform: [{ rotate }] }]}>
      <View style={[styles.indicator, { borderColor: color }]} />
    </Animated.View>
  );
}

export function WorldPortal({ id, discovery, disabled, onSelect }: Props) {
  const { colors, scheme } = useAppTheme();
  const [width, setWidth] = useState(0);
  const size = Math.min(width, 340);
  const radius = (size - target - 12) / 2;
  const compact = size < 260;
  const accent = scheme === 'dark' ? worldModePalettes[id].accent : colors.textPrimary;
  const selected = WORLD_MODES[id];

  return (
    <View testID="world-portal" style={styles.portal} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <View style={[styles.center, compact ? styles.grid : { width: size, height: size }]}>
        {!compact && (
          <>
            <View style={[styles.ring, { borderColor: colors.borderStrong }]} />
            <View style={[styles.core, styles.center, { backgroundColor: colors.surfaceSecondary, borderColor: accent }]}>
              <WorldBackdrop id={id} radius={100} animated />
              <WorldIcon id={id} size={46} />
            </View>
            <OrbitIndicator index={WORLD_MODE_IDS.indexOf(id)} color={accent} />
          </>
        )}
        {WORLD_MODE_IDS.map((world, index) => {
          const radians = index * 2 * Math.PI / WORLD_MODE_IDS.length;
          const active = world === id;
          const position = compact ? undefined : {
            position: 'absolute' as const,
            left: size / 2 - target / 2 + radius * Math.sin(radians),
            top: size / 2 - target / 2 - radius * Math.cos(radians),
          };
          return (
            <Pressable key={world} testID={'orbit-' + world} disabled={disabled}
              accessibilityRole="button" accessibilityLabel={'Preview ' + WORLD_MODES[world].label}
              accessibilityState={{ selected: active, disabled }} onPress={() => onSelect(world)}
              style={[styles.node, styles.center, position, {
                backgroundColor: active ? colors.surfaceTertiary : colors.surfacePrimary,
                borderColor: active ? accent : colors.borderDefault, borderWidth: active ? 2 : 1,
              }]}>
              <WorldIcon id={world} size={active ? 25 : 21} />
            </Pressable>
          );
        })}
      </View>
      <Text accessibilityLiveRegion="polite" style={[styles.name, { color: accent }]}>{selected.label}</Text>
      <Text style={{ color: colors.textSecondary }}>{selected.subtitle}</Text>
      <WorldPortalPreview appearance={id} discovery={discovery} />
    </View>
  );
}

const styles = StyleSheet.create({
  portal: { alignItems: 'center', marginTop: 16, gap: 6 },
  center: { alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, width: '100%' },
  node: { width: target, height: target, borderRadius: target / 2 },
  ring: { position: 'absolute', top: 28, left: 28, right: 28, bottom: 28, borderRadius: 180, borderWidth: 1 },
  core: { width: '50%', aspectRatio: 1, borderWidth: 1, borderRadius: 100 },
  indicator: { position: 'absolute', top: 2, width: 52, height: 52, borderRadius: 26, borderWidth: 2 },
  name: { fontSize: 24, fontWeight: '800' },
});
