import React, { useEffect, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';
import { useNexaReducedMotion } from '@/motion/useNexaReducedMotion';

type Props = Readonly<{ identity: string; backdrop?: boolean; children: React.ReactNode }>;

/** Animate only the new local decoration. Never retain the previous account's content. */
export function WorldReveal({ identity, children, backdrop = false }: Props): React.JSX.Element {
  const reduced = useNexaReducedMotion();
  const [opacity] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (reduced) return;
    opacity.setValue(backdrop ? 0 : 0.45);
    const transition = Animated.timing(opacity, { toValue: 1, duration: backdrop ? 360 : 220, useNativeDriver: true });
    transition.start();
    return () => transition.stop();
  }, [backdrop, identity, opacity, reduced]);

  if (backdrop) {
    const scale = reduced ? 1 : opacity.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] });
    return (
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
        opacity: reduced ? 1 : opacity, transform: [{ scale }],
      }]}>
        {children}
      </Animated.View>
    );
  }
  return <Animated.View style={{ opacity: reduced ? 1 : opacity }}>{children}</Animated.View>;
}
