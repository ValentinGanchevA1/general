import { useLanguage } from '@/i18n/useLanguage';
import React, { useEffect, useState } from 'react';
import {
  Animated,
  Easing,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import type { MapClusterPoint, MapEntityKind } from '@g88/shared';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useAppTheme } from '@/theme';

import {
  clusterAccessibilityLabel,
  resolveNexaClusterVisual,
  type NexaClusterMode,
  type NexaClusterShape,
} from './nexaClusterVisuals';
import {
  NEXA_MARKER_SELECTION_PULSE_TOTAL_MS,
  shouldAnimateNexaMarkerSelection,
} from './nexaMarkerMotion';
import { clusterVisualKey } from './markerVisualKeys';

interface Props {
  point: MapClusterPoint;
  selected?: boolean;
  showComposition?: boolean;
  reduceMotion?: boolean;
}

const ROOT_SIZE = 68;

function ClusterMarkerImpl({
  point,
  selected = false,
  showComposition = true,
  reduceMotion = true,
}: Props): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const visual = resolveNexaClusterVisual(point);
  const [selectionPulse] = useState(() => new Animated.Value(0));
  const animateSelection = shouldAnimateNexaMarkerSelection(selected, reduceMotion);
  const semanticColor =
    visual.mode === 'user'
      ? colors.entityPerson
      : visual.mode === 'event'
        ? colors.entityEvent
        : visual.mode === 'listing'
          ? colors.entityListing
          : visual.mode === 'place'
            ? colors.discovery
            : colors.borderStrong;
  const pulseColor = visual.mode === 'mixed' ? colors.actionPrimary : semanticColor;

  useEffect(() => {
    selectionPulse.stopAnimation();
    selectionPulse.setValue(0);

    if (!animateSelection) return undefined;

    const animation = Animated.timing(selectionPulse, {
      toValue: 1,
      duration: NEXA_MARKER_SELECTION_PULSE_TOTAL_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });

    animation.start();
    return () => animation.stop();
  }, [animateSelection, selectionPulse]);

  const fillColor =
    visual.mode === 'user'
      ? colors.actionSoft
      : visual.mode === 'event' || visual.mode === 'place'
        ? colors.discoverySoft
        : visual.mode === 'listing'
          ? colors.surfacePrimary
          : colors.surfaceSecondary;

  const shapeStyle = clusterShapeStyle(
    visual.shape,
    visual.size,
    semanticColor,
    fillColor,
  );
  const showCompositionGlyphs =
    showComposition && visual.showCompositionGlyphs;

  const labelFontSize =
    visual.countLabel.length >= 4
      ? 10
      : visual.size >= 56
        ? 15
        : visual.size >= 48
          ? 14
          : 13;

  const pulseOpacity = selectionPulse.interpolate({
    inputRange: [0, 0.3, 1],
    outputRange: [0, 0.5, 0],
  });
  const pulseScale = selectionPulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.86, 1.18],
  });

  return (
    <View
      style={styles.root}
      accessible
      accessibilityRole="button"
      accessibilityLabel={clusterAccessibilityLabel(point)}
      accessibilityHint={translate("Zooms in to reveal nearby items")}
      accessibilityState={{ selected }}
    >
      {animateSelection ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.selectionPulse,
            {
              borderColor: pulseColor,
              shadowColor: pulseColor,
              opacity: pulseOpacity,
              transform: [{ scale: pulseScale }],
            },
          ]}
        />
      ) : null}

      {selected ? (
        <View
          pointerEvents="none"
          style={[
            styles.selectedRing,
            {
              borderColor: colors.actionPrimary,
              shadowColor: colors.actionPrimary,
            },
          ]}
        />
      ) : null}

      <View style={styles.shapeStage} pointerEvents="none">
        {visual.shape === 'star' ? (
          <View
            style={[
              styles.starGlow,
              {
                width: visual.size,
                height: visual.size,
                borderRadius: visual.size / 2,
                backgroundColor: fillColor,
              },
            ]}
          >
            <Icon
              name="star-four-points"
              size={visual.size}
              color={semanticColor}
            />
          </View>
        ) : (
          <View style={[styles.shape, shapeStyle]} />
        )}
      </View>

      <View
        pointerEvents="none"
        style={[
          styles.contentStage,
          { width: visual.size, height: visual.size },
        ]}
      >
        <Text
          style={[
            styles.count,
            { color: colors.textPrimary, fontSize: labelFontSize },
            showCompositionGlyphs && styles.mixedCount,
          ]}
        >
          {visual.countLabel}
        </Text>

        {showCompositionGlyphs ? (
          <View style={styles.compositionRow}>
            {visual.composition.activeKinds.map((kind) => (
              <CompositionGlyph
                key={kind}
                kind={kind}
                color={clusterKindColor(kind, colors)}
              />
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function clusterKindColor(
  kind: MapEntityKind,
  colors: ReturnType<typeof useAppTheme>['colors'],
): string {
  if (kind === 'user') return colors.entityPerson;
  if (kind === 'event') return colors.entityEvent;
  if (kind === 'place') return colors.discovery;
  return colors.entityListing;
}

function clusterShapeStyle(
  shape: NexaClusterShape,
  size: number,
  borderColor: string,
  backgroundColor: string,
): ViewStyle {
  if (shape === 'square') {
    const side = size * 0.88;
    return {
      width: side,
      height: side,
      borderRadius: Math.max(7, side * 0.18),
      borderColor,
      backgroundColor,
    };
  }

  return {
    width: size,
    height: size,
    borderRadius: size / 2,
    borderColor,
    backgroundColor,
  };
}

function CompositionGlyph({
  kind,
  color,
}: {
  kind: MapEntityKind;
  color: string;
}): React.JSX.Element {
  if (kind === 'event') {
    return <Icon name="star-four-points" size={7} color={color} />;
  }
  if (kind === 'place') {
    return <Icon name="map-marker-radius-outline" size={8} color={color} />;
  }

  const style = compositionGlyphStyle(kind, color);
  return <View style={[styles.compositionGlyph, style]} />;
}

function compositionGlyphStyle(kind: MapEntityKind, color: string): ViewStyle {
  if (kind === 'listing') {
    return {
      width: 6,
      height: 6,
      borderRadius: 1.5,
      backgroundColor: color,
    };
  }

  return {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: color,
  };
}

function clusterMarkerPropsEqual(prev: Props, next: Props): boolean {
  return (
    prev.selected === next.selected &&
    prev.showComposition === next.showComposition &&
    prev.reduceMotion === next.reduceMotion &&
    clusterVisualKey(prev.point) === clusterVisualKey(next.point) &&
    prev.point.lat === next.point.lat &&
    prev.point.lng === next.point.lng
  );
}

export const ClusterMarker = React.memo(ClusterMarkerImpl, clusterMarkerPropsEqual);

export function clusterModeLabel(mode: NexaClusterMode): string {
  if (mode === 'user') return 'People';
  if (mode === 'event') return 'Events';
  if (mode === 'listing') return 'Listings';
  if (mode === 'place') return 'Active places';
  return 'Mixed';
}

const styles = StyleSheet.create({
  root: {
    width: ROOT_SIZE,
    height: ROOT_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'visible',
  },
  shapeStage: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shape: {
    position: 'absolute',
    borderWidth: 2.25,
  },
  starGlow: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  contentStage: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: {
    fontWeight: '800',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  mixedCount: {
    transform: [{ translateY: -3 }],
  },
  compositionRow: {
    position: 'absolute',
    bottom: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  compositionGlyph: {
    opacity: 0.95,
  },
  selectionPulse: {
    position: 'absolute',
    width: 66,
    height: 66,
    borderRadius: 33,
    borderWidth: 1,
    shadowOpacity: 0.36,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
    elevation: 7,
  },
  selectedRing: {
    position: 'absolute',
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 1.5,
    shadowOpacity: 0.32,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
    elevation: 8,
  },
});
