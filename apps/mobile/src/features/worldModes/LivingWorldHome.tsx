import { useLanguage } from '@/i18n/useLanguage';
import React, { useEffect, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { useNexaReducedMotion } from '@/motion/useNexaReducedMotion';
import type { RootStackParamList } from '@/navigation/AppNavigator';
import { openRootScreen } from '@/navigation/openRootScreen';
import { useAppTheme } from '@/theme';
import { worldModePalettes } from '@/theme/worldModePalettes';
import { WorldBackdrop, WorldIcon } from './WorldArt';
import { skies, worldHomes, type DayPhase } from './livingWorld';
import { WORLD_MODES, type WorldModeId } from './worldModes';

type Props = Readonly<{
  id: WorldModeId;
  phase: DayPhase;
  running: boolean;
  top: number;
  height: number;
  onDismiss: () => void;
}>;

function Sky({ phase, running }: Pick<Props, 'phase' | 'running'>) {
  const reduced = useNexaReducedMotion();
  const { scheme, colors } = useAppTheme();
  const sky = skies[phase];
  const [progress] = useState(() => new Animated.Value(0));
  const animate = running && !reduced;

  useEffect(() => {
    if (!animate) return;
    progress.setValue(0);
    const leg = (toValue: number) => Animated.timing(progress, {
      toValue, duration: 5400, easing: Easing.inOut(Easing.sin),
      isInteraction: false, useNativeDriver: true,
    });
    const loop = Animated.loop(Animated.sequence([leg(1), leg(0)]));
    loop.start();
    return () => loop.stop();
  }, [animate, progress, phase]);

  const color = scheme === 'dark' ? sky.tint : colors.textSecondary;
  const drift = animate ? progress.interpolate({ inputRange: [0, 1], outputRange: [-9, 9] }) : 0;
  const rise = animate ? progress.interpolate({ inputRange: [0, 1], outputRange: [0, sky.drift] }) : 0;
  return (
    <Animated.View pointerEvents="none" style={[styles.sky, {
      transform: [{ translateX: drift }, { translateY: rise }],
    }]}>
      <View style={[styles.aura, { backgroundColor: color }]} />
      <Icon name={sky.icon} size={22} color={color} />
    </Animated.View>
  );
}

export function LivingWorldHome({ id, phase, running, top, height, onDismiss }: Props) {
  const { t: translate } = useLanguage();
  const { colors, scheme } = useAppTheme();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { title, destination } = worldHomes[id];
  const caption = WORLD_MODES[id].label + ' · ' + phase;
  const accent = scheme === 'dark' ? worldModePalettes[id].accent : colors.textPrimary;

  const open = () => {
    if (destination === 'SavedPlaces') navigation.navigate('Account', { screen: 'SavedPlaces' });
    else if (destination === 'Discover') navigation.navigate('Main', { screen: 'Discover' });
    else if (destination === 'Events') navigation.navigate('Main', { screen: 'Pulse', params: { filter: 'events' } });
    else openRootScreen(navigation, destination);
  };

  return (
    <View testID="living-world-home" style={[styles.shell, {
      top, height, backgroundColor: colors.surfacePrimary, borderColor: colors.borderDefault,
    }]}>
      <WorldBackdrop id={id} radius={18} compact phase={phase} />
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={StyleSheet.absoluteFill}>
        <Sky phase={phase} running={running} />
      </View>
      <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={caption + ', ' + title}
        style={styles.shortcut}>
        <WorldIcon id={id} />
        <View style={styles.copy}>
          <Text numberOfLines={1} style={[styles.caption, { color: accent }]}>{caption}</Text>
          <Text numberOfLines={1} style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
        </View>
      </Pressable>
      <Pressable onPress={onDismiss} accessibilityRole="button" accessibilityLabel={translate("Hide World welcome")}
        style={styles.dismiss}>
        <Icon name="close" size={18} color={colors.textSecondary} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { position: 'absolute', zIndex: 12, left: 16, right: 16, flexDirection: 'row', alignItems: 'center',
    borderWidth: 1, overflow: 'hidden', borderRadius: 18 },
  shortcut: { flex: 1, height: '100%', paddingLeft: 14, paddingRight: 48, gap: 10,
    flexDirection: 'row', alignItems: 'center' },
  copy: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontWeight: '700' },
  caption: { fontSize: 12, fontWeight: '600' },
  dismiss: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  sky: { position: 'absolute', right: 46, top: '50%', marginTop: -18, width: 36, height: 36,
    alignItems: 'center', justifyContent: 'center' },
  aura: { position: 'absolute', width: 66, height: 66, borderRadius: 33, opacity: 0.13 },
});
