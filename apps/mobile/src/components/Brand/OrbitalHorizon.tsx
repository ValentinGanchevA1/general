import { useLanguage } from '@/i18n/useLanguage';
import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';

import { nexaDark, useAppTheme } from '@/theme';
import earth from '../../../assets/earth-orbit.jpg';

export function OrbitalHorizon({ launch = false }: Readonly<{ launch?: boolean }>): React.JSX.Element {
  const { colors } = useAppTheme();
  const edge = launch ? nexaDark.canvas : colors.canvas;
  return (
    <View pointerEvents="none" style={styles.clip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Image accessible={false} source={earth} resizeMode="cover" fadeDuration={0} style={styles.earth} />
      <LinearGradient
        colors={[launch ? edge : nexaDark.canvas, 'transparent', 'transparent', edge]}
        locations={[0, 0.35, 0.61, 1]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

export function OrbitHeader({ compact = false, registration = false }: Readonly<{ compact?: boolean; registration?: boolean }>): React.JSX.Element {
  const { t: translate } = useLanguage();
  return (
    <View style={[styles.banner, registration ? styles.registration : compact && styles.compact]}>
      <OrbitalHorizon />
      <View accessible accessibilityLabel={translate("NEXUS · Many Worlds")} style={styles.lockup}>
        <Text allowFontScaling={false} style={styles.name}>NE<Text style={styles.accent}>X</Text>US</Text>
        <Text allowFontScaling={false} style={styles.worlds}>{translate("MANY WORLDS")}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { ...StyleSheet.absoluteFillObject, overflow: 'hidden' },
  // A bundled image supplies its intrinsic size unless BOTH dimensions are overridden.
  earth: { width: '100%', height: '100%' },
  banner: { width: '100%', height: 190, justifyContent: 'flex-start', alignItems: 'center' },
  compact: { height: 164 },
  registration: { height: 122 },
  lockup: { alignItems: 'center', marginTop: 2 },
  name: { color: '#F6F8FF', fontSize: 28, fontWeight: '600', letterSpacing: 7 },
  accent: { color: '#B9A6FF' },
  worlds: { color: '#D5DBED', fontSize: 10, letterSpacing: 4, fontWeight: '500' },
});
