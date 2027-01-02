import { useLanguage } from '@/i18n/useLanguage';
import { WorldBackdrop } from '@/features/worldModes/WorldArt';
// Compact "Trending nearby" card from viewport points (client-only).
// Collapsed: title + activity counters. Expanded: ranked entity rows.

import React, { useMemo, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { publicPlaceTrendingStore } from '@/features/places/publicPlaceTrending.store';
import { savedPlaceMapFocusStore } from '@/features/places/savedPlaceMapFocus.store';
import { fontSize, useAppTheme, type ThemeColors } from '@/theme';
import { useWorldModeVisuals } from '@/features/worldModes/useWorldModeVisuals';

import {
	MAP_CHROME_GAP,
	MAP_CHROME_H_INSET,
	WEATHER_WIDGET_HEIGHT,
	WEATHER_WIDGET_WIDTH,
} from './mapChromeLayout';
import { type TrendingItem, formatDistanceM } from './buildTrending';
import {
	mergeTrendingWithPublicPlace,
	type TrendingCardRow,
} from './placeTrendingRows';

export interface TrendingSummary {
	people: number;
	events: number;
	listings: number;
}

export interface TrendingCardProps {
	items: TrendingItem[];
	onPressItem: (item: TrendingItem) => void;
	top: number;
	visible: boolean;
	collapsed?: boolean;
	onToggleCollapse?: () => void;
	summary?: TrendingSummary;
}

function formatSummary(summary: TrendingSummary | undefined): string | null {
	if (!summary) return null;
	const { people, events, listings } = summary;
	const total = people + events + listings;
	if (total <= 0) return null;
	const parts: string[] = [];
	if (people > 0) parts.push(`${people} active`);
	if (events > 0) parts.push(`${events} event${events === 1 ? '' : 's'}`);
	if (listings > 0) parts.push(`${listings} listing${listings === 1 ? '' : 's'}`);
	return parts.join(' · ');
}

export function TrendingCard({ items, onPressItem, top, visible, collapsed = true, onToggleCollapse, summary }: TrendingCardProps): React.JSX.Element | null {
  const { t: translate } = useLanguage();
	const { colors, shadow } = useAppTheme();
	const worldVisuals = useWorldModeVisuals();
	const styles = useMemo(() => createStyles(colors), [colors]);
	const summaryLine = useMemo(() => formatSummary(summary), [summary]);
	const publicPlaces = useSyncExternalStore(
		publicPlaceTrendingStore.subscribe,
		publicPlaceTrendingStore.getSnapshot,
		publicPlaceTrendingStore.getSnapshot,
	);
	const rows = useMemo(
		() => mergeTrendingWithPublicPlace(items, publicPlaces, 3),
		[items, publicPlaces],
	);
	const hasBody = rows.length > 0;
	if (!visible || (!hasBody && summaryLine == null)) return null;

	const canToggle = typeof onToggleCollapse === 'function' && hasBody;
	const kindDot = (kind: TrendingCardRow['kind']): string => {
		if (kind === 'event') return colors.entityEvent;
		if (kind === 'listing') return colors.entityListing;
		if (kind === 'place') return colors.discovery;
		return colors.entityUser;
	};

	const pressRow = (row: TrendingCardRow): void => {
		if (row.kind === 'place') {
			savedPlaceMapFocusStore.requestPoint(row.point);
			return;
		}
		onPressItem(row);
	};

	return (
		<View style={[styles.wrap, { top }]} pointerEvents="box-none">
			<View style={[styles.card, shadow(0.12), worldVisuals.active ? { borderColor: worldVisuals.accent } : undefined]}>
				{worldVisuals.id ? <WorldBackdrop id={worldVisuals.id} radius={16} compact animated /> : null}
				<Pressable
					onPress={canToggle ? onToggleCollapse : undefined}
					style={({ pressed }) => [styles.headerBlock, pressed && canToggle && styles.pressed]}
					accessibilityRole={canToggle ? 'button' : undefined}
					accessibilityLabel={canToggle ? (collapsed ? `Expand trending nearby. ${summaryLine ?? ''}` : translate("Collapse trending nearby")) : `Trending nearby. ${summaryLine ?? ''}`}
					accessibilityState={canToggle ? { expanded: !collapsed } : undefined}
					hitSlop={6}
				>
					<View style={styles.headerTextCol}>
						<View style={styles.headingRow}>
							<Icon name="trending-up" size={15} color={colors.discovery} />
							<Text style={styles.heading} numberOfLines={1}>{translate("Trending nearby")}</Text>
						</View>
						{summaryLine ? <Text style={styles.summary} numberOfLines={1}>{summaryLine}</Text> : null}
					</View>
					{canToggle ? <Icon name={collapsed ? 'chevron-down' : 'chevron-up'} size={18} color={colors.textMuted} /> : null}
				</Pressable>

				{!collapsed && hasBody ? rows.map((row, index) => {
					const trailing = row.kind === 'place'
						? row.activityLabel
						: formatDistanceM(row.distanceM);
					const accessibilityMeta = row.kind === 'place'
						? row.activityLabel
						: trailing || 'nearby';
					return (
						<Pressable
							key={`${row.kind}:${row.id}`}
							onPress={() => pressRow(row)}
							style={({ pressed }) => [styles.row, index > 0 && styles.rowBorder, pressed && styles.pressed]}
							accessibilityRole="button"
							accessibilityLabel={`${row.title}, ${accessibilityMeta}`}
						>
							{row.kind === 'place' ? (
								<Icon name="map-marker-radius" size={14} color={kindDot(row.kind)} />
							) : (
								<View style={[styles.dot, { backgroundColor: kindDot(row.kind) }]} />
							)}
							<Text style={styles.title} numberOfLines={1}>{row.title}</Text>
							{trailing ? (
								<Text
									style={row.kind === 'place' ? styles.activity : styles.distance}
									numberOfLines={1}
								>
									{trailing}
								</Text>
							) : null}
						</Pressable>
					);
				}) : null}
			</View>
		</View>
	);
}

function createStyles(colors: ThemeColors) {
	return StyleSheet.create({
		wrap: { position: 'absolute', left: MAP_CHROME_H_INSET, right: MAP_CHROME_H_INSET + WEATHER_WIDGET_WIDTH + MAP_CHROME_GAP, zIndex: 23 },
		card: { minHeight: WEATHER_WIDGET_HEIGHT, backgroundColor: colors.surfaceRaised, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderSubtle, borderRadius: 16, paddingVertical: 8, paddingHorizontal: 12, justifyContent: 'center' },
		headerBlock: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 38 },
		headerTextCol: { flex: 1, minWidth: 0, gap: 2 },
		headingRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
		heading: { color: colors.textPrimary, fontSize: 13, fontWeight: '800' },
		summary: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
		row: { flexDirection: 'row', alignItems: 'center', minHeight: 42, paddingVertical: 7, gap: 8 },
		rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
		dot: { width: 8, height: 8, borderRadius: 4 },
		title: { flex: 1, color: colors.textPrimary, fontSize: fontSize.sm, fontWeight: '600' },
		distance: { color: colors.textMuted, fontSize: fontSize.xs, fontWeight: '600' },
		activity: { maxWidth: 116, color: colors.textMuted, fontSize: fontSize.xs, fontWeight: '600' },
		pressed: { opacity: 0.72 },
	});
}
