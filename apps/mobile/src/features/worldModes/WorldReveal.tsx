import React, { useEffect, useState } from 'react';
import { Animated } from 'react-native';
import { useNexaReducedMotion } from '@/motion/useNexaReducedMotion';

type Props = Readonly<{ identity: string; children: React.ReactNode }>;

/** Animate only the new local decoration. Never retain the previous account's content. */
export function WorldReveal({ identity, children }: Props): React.JSX.Element {
  const reduced = useNexaReducedMotion();
  const [opacity] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (reduced) return;
    opacity.setValue(0.45);
    const transition = Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true });
    transition.start();
    return () => transition.stop();
  }, [identity, opacity, reduced]);

  return <Animated.View style={{ opacity: reduced ? 1 : opacity }}>{children}</Animated.View>;
}
