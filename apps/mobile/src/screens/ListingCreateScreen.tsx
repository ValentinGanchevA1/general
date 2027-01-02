import { useLanguage } from '@/i18n/useLanguage';
// apps/mobile/src/screens/ListingCreateScreen.tsx
// Listing creation: Wanted posts use the legacy buy flow; sell-side Marketplace
// creation writes an explicit first-class marketplace kind.

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE, type LatLng as RNLatLng } from 'react-native-maps';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import {
  LISTING_LIMITS,
  type CreateListingRequest,
  type CreateMarketplaceListingRequest,
  type LatLng,
  type MarketplaceKind,
} from '@g88/shared';
import type { CommerceStackParamList } from '@/navigation/stacks';
import { setPendingMapFocus } from '@/navigation/pendingMapFocus';
import { useUserLocation } from '@/features/location/useUserLocation';
import { createListing } from '@/features/trading/useTrading';
import { createMarketplaceListing } from '@/features/trading/useMarketplace';
import { pickAndUploadListingImage } from '@/features/trading/listingImage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { FormField } from '@/components/FormField';
import { useAppTheme, type ThemeColors } from '@/theme';
import { useNexaReducedMotion } from '@/motion/useNexaReducedMotion';
import { extractMessage } from '@/utils/extractMessage';

type Nav = NativeStackNavigationProp<CommerceStackParamList>;
type R = RouteProp<CommerceStackParamList, 'ListingCreate'>;
type Styles = ReturnType<typeof createStyles>;

const FALLBACK: LatLng = { lat: 43.21, lng: 27.92 };
const DEFAULT_CURRENCY = 'EUR';
const WANTED_CATEGORIES = ['Electronics', 'Furniture', 'Clothing', 'Sports', 'Home', 'Books', 'Other'] as const;

const MARKETPLACE_OPTIONS: ReadonlyArray<{ key: MarketplaceKind; label: string }> = [
  { key: 'for_sale', label: 'For Sale' },
  { key: 'service', label: 'Service' },
  { key: 'job', label: 'Job' },
  { key: 'local_deal', label: 'Local Deal' },
];

const MARKETPLACE_CATEGORIES: Record<MarketplaceKind, readonly string[]> = {
  for_sale: ['Electronics', 'Furniture', 'Clothing', 'Sports', 'Home', 'Books', 'Other'],
  service: ['Home Services', 'Tech', 'Beauty', 'Lessons', 'Transport', 'Other'],
  job: ['Hospitality', 'Retail', 'Tech', 'Trades', 'Delivery', 'Other'],
  local_deal: ['Food & Drink', 'Shopping', 'Wellness', 'Entertainment', 'Services', 'Other'],
};

function copyForKind(kind: MarketplaceKind): {
  header: string;
  titlePlaceholder: string;
  priceLabel: string;
  descriptionPlaceholder: string;
  submit: string;
} {
  switch (kind) {
    case 'service':
      return {
        header: 'Offer a service',
        titlePlaceholder: 'What service do you offer?',
        priceLabel: 'Starting price',
        descriptionPlaceholder: 'What is included, availability, service area…',
        submit: 'Post',
      };
    case 'job':
      return {
        header: 'Post a job',
        titlePlaceholder: 'What role are you hiring for?',
        priceLabel: 'Compensation',
        descriptionPlaceholder: 'Role, schedule, requirements, how to apply…',
        submit: 'Post',
      };
    case 'local_deal':
      return {
        header: 'Add a local deal',
        titlePlaceholder: 'What is the deal?',
        priceLabel: 'Deal price',
        descriptionPlaceholder: 'What is included, terms, availability…',
        submit: 'Post',
      };
    case 'for_sale':
    default:
      return {
        header: 'Sell an item',
        titlePlaceholder: 'What are you selling?',
        priceLabel: 'Price',
        descriptionPlaceholder: 'Condition, details, pickup notes…',
        submit: 'List',
      };
  }
}

export function ListingCreateScreen(): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const S = useMemo(() => createStyles(colors), [colors]);
  const nav = useNavigation<Nav>();
  const route = useRoute<R>();
  const { coords } = useUserLocation();
  const reduceMotion = useNexaReducedMotion();
  const mapRef = useRef<MapView>(null);
  const hasCentered = useRef(false);
  const priceRef = useRef<TextInput>(null);
  const descriptionRef = useRef<TextInput>(null);
  const mode = route.params?.mode === 'buy' ? 'buy' : 'sell';
  const initialLocation = route.params?.initialLocation;
  const initialKind = route.params?.marketplaceKind ?? 'for_sale';
  const [marketplaceKind, setMarketplaceKind] = useState<MarketplaceKind>(initialKind);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [currency] = useState<string>(DEFAULT_CURRENCY);
  const initialCategory = mode === 'buy'
    ? WANTED_CATEGORIES[0]
    : MARKETPLACE_CATEGORIES[initialKind][0];
  const [category, setCategory] = useState<string>(initialCategory ?? 'Other');
  const [pin, setPin] = useState<LatLng | null>(initialLocation ?? null);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    nav.setOptions({ headerShown: false });
  }, [nav]);

  const venue = pin ?? coords ?? FALLBACK;
  const priceCents = useMemo(() => {
    const n = Number.parseFloat(price);
    return Number.isNaN(n) ? Number.NaN : Math.round(n * 100);
  }, [price]);
  const canSubmit = title.trim().length > 0
    && !Number.isNaN(priceCents)
    && priceCents >= 0
    && !submitting
    && !uploading;
  const marketplaceCopy = copyForKind(marketplaceKind);
  const categories = mode === 'buy' ? WANTED_CATEGORIES : MARKETPLACE_CATEGORIES[marketplaceKind];

  const onPickPhoto = useCallback(async () => {
    setUploading(true);
    setError(null);
    try {
      const url = await pickAndUploadListingImage();
      if (url) setThumbnailUrl(url);
    } catch (err) {
      setError(extractMessage(err, 'Could not upload that photo. Please try again.'));
    } finally {
      setUploading(false);
    }
  }, []);

  const onKindChange = useCallback((next: MarketplaceKind): void => {
    setMarketplaceKind(next);
    setCategory(MARKETPLACE_CATEGORIES[next][0] ?? 'Other');
  }, []);

  const onSubmit = useCallback(async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const common = {
        title: title.trim(),
        priceCents,
        currency,
        category,
        location: venue,
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
      };

      const created = mode === 'buy'
        ? await createListing({ ...common, mode: 'buy' } satisfies CreateListingRequest)
        : await createMarketplaceListing({
            ...common,
            marketplaceKind,
          } satisfies CreateMarketplaceListingRequest);

      setPendingMapFocus({
        listingId: created.id,
        lat: created.location.lat,
        lng: created.location.lng,
        title: created.title,
        mode: created.mode,
        priceCents: created.priceCents,
        currency: created.currency,
        category: created.category,
        thumbnailUrl: created.thumbnailUrl,
      });
      const root = nav.getParent();
      if (root) {
        root.navigate({
          name: 'Main',
          params: {
            screen: 'Map',
            params: {
              focusListingId: created.id,
              focusLat: created.location.lat,
              focusLng: created.location.lng,
            },
          },
          merge: true,
        } as never);
      } else {
        nav.replace('ListingDetail', { listingId: created.id });
      }
    } catch (err) {
      setError(extractMessage(err, 'Could not create the listing. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, category, currency, description, marketplaceKind, mode, nav, priceCents, thumbnailUrl, title, venue]);

  const onDragEnd = useCallback((c: RNLatLng) => setPin({ lat: c.latitude, lng: c.longitude }), []);
  useEffect(() => {
    const target = initialLocation ?? coords;
    if (target && !hasCentered.current) {
      hasCentered.current = true;
      mapRef.current?.animateToRegion(
        {
          latitude: target.lat,
          longitude: target.lng,
          latitudeDelta: 0.02,
          longitudeDelta: 0.02,
        },
        reduceMotion ? 0 : 400,
      );
    }
  }, [coords, initialLocation, reduceMotion]);

  const headerTitle = mode === 'buy' ? 'Looking to buy' : marketplaceCopy.header;
  const titlePlaceholder = mode === 'buy' ? 'What are you looking for?' : marketplaceCopy.titlePlaceholder;
  const priceLabel = mode === 'buy' ? 'Budget' : marketplaceCopy.priceLabel;
  const descriptionPlaceholder = mode === 'buy'
    ? 'Condition, preferred pickup, details…'
    : marketplaceCopy.descriptionPlaceholder;
  const submitLabel = mode === 'buy' ? 'Post' : marketplaceCopy.submit;

  return (
    <KeyboardAvoidingView style={S.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader
        title={translate(headerTitle)}
        bordered
        right={(
          <TouchableOpacity
            onPress={() => void onSubmit()}
            disabled={!canSubmit}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={translate(submitLabel)}
          >
            {submitting ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text style={[S.create, !canSubmit && S.createDisabled]}>{translate(submitLabel)}</Text>
            )}
          </TouchableOpacity>
        )}
      />

      <ScrollView
        style={S.scroll}
        contentContainerStyle={S.content}
        keyboardShouldPersistTaps="handled"
      >
        {mode === 'sell' ? (
          <>
            <Text style={S.label}>{translate("Type")}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={S.chips}
            >
              {MARKETPLACE_OPTIONS.map((option) => (
                <Chip
                  key={option.key}
                  active={option.key === marketplaceKind}
                  label={translate(option.label)}
                  onPress={() => onKindChange(option.key)}
                  styles={S}
                />
              ))}
            </ScrollView>
          </>
        ) : null}

        <Text style={S.label}>{translate("Photo")} <Text style={S.optional}>{translate("(optional)")}</Text></Text>
        <TouchableOpacity
          style={S.photoWrap}
          onPress={() => void onPickPhoto()}
          disabled={uploading}
          activeOpacity={0.8}
        >
          {thumbnailUrl ? (
            <>
              <Image source={{ uri: thumbnailUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" />
              {!uploading ? (
                <View style={S.photoEditBadge}>
                  <Icon name="camera" size={14} color="#FFFFFF" />
                  <Text style={S.photoEditText}>{translate("Change")}</Text>
                </View>
              ) : null}
            </>
          ) : !uploading ? (
            <View style={S.photoEmpty}>
              <Icon name="camera-plus-outline" size={28} color={colors.primary} />
              <Text style={S.photoEmptyText}>{translate("Add a photo")}</Text>
            </View>
          ) : null}
          {uploading ? (
            <View style={S.photoUploading}>
              <ActivityIndicator color="#FFFFFF" />
              <Text style={S.photoOverlayText}>{translate("Uploading…")}</Text>
            </View>
          ) : null}
        </TouchableOpacity>

        <FormField
          label={translate("Title")}
          placeholder={translate(titlePlaceholder)}
          value={title}
          onChangeText={setTitle}
          maxLength={LISTING_LIMITS.titleMax}
          autoFocus
          returnKeyType="next"
          onSubmitEditing={() => priceRef.current?.focus()}
          testID="listing-create-title"
        />

        <Text style={S.label}>{translate(priceLabel)}</Text>
        <View style={S.priceRow}>
          <TextInput
            ref={priceRef}
            style={[S.input, { flex: 1 }]}
            placeholder="0.00"
            placeholderTextColor={colors.textFaint}
            value={price}
            onChangeText={(text) => setPrice(text.replace(/[^0-9.]/g, ''))}
            keyboardType="decimal-pad"
            returnKeyType="next"
            onSubmitEditing={() => descriptionRef.current?.focus()}
            testID="listing-create-price"
          />
          <View style={S.currencyBadge}>
            <Text style={S.currencyBadgeText}>{currency}</Text>
          </View>
        </View>

        <Text style={S.label}>{translate("Category")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={S.chips}>
          {categories.map((item) => (
            <Chip
              key={item}
              active={item === category}
              label={item}
              onPress={() => setCategory(item)}
              styles={S}
            />
          ))}
        </ScrollView>

        <FormField
          ref={descriptionRef}
          label={translate("Description (optional)")}
          placeholder={translate(descriptionPlaceholder)}
          value={description}
          onChangeText={setDescription}
          maxLength={LISTING_LIMITS.descriptionMax}
          multiline
          textAlignVertical="top"
          style={S.multiline}
          testID="listing-create-description"
        />

        <Text style={S.label}>{translate("Location")} <Text style={S.optional}>{translate("(drag the pin)")}</Text></Text>
        <View style={S.mapWrap}>
          <MapView
            ref={mapRef}
            provider={PROVIDER_GOOGLE}
            style={StyleSheet.absoluteFill}
            initialRegion={{
              latitude: venue.lat,
              longitude: venue.lng,
              latitudeDelta: 0.02,
              longitudeDelta: 0.02,
            }}
          >
            <Marker
              draggable
              coordinate={{ latitude: venue.lat, longitude: venue.lng }}
              onDragEnd={(event) => onDragEnd(event.nativeEvent.coordinate)}
            />
          </MapView>
        </View>

        {error ? (
          <View style={S.errorBox}>
            <Icon name="alert-circle-outline" size={16} color={colors.danger} style={{ marginRight: 8 }} />
            <Text style={S.errorText}>{translate(error)}</Text>
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Chip({
  active,
  label,
  onPress,
  styles,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
  styles: Styles;
}): React.JSX.Element {
  return (
    <TouchableOpacity style={[styles.chip, active && styles.chipActive]} onPress={onPress}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    create: { color: colors.primary, fontSize: 16, fontWeight: '700' },
    createDisabled: { color: colors.borderStrong },
    scroll: { flex: 1 },
    content: { padding: 16, paddingBottom: 48 },
    label: {
      color: colors.textSecondary,
      fontSize: 12,
      fontWeight: '600',
      textTransform: 'uppercase',
      letterSpacing: 0.8,
      marginTop: 18,
      marginBottom: 8,
    },
    optional: { color: colors.textFaint, textTransform: 'none', fontWeight: '400' },
    input: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: colors.textPrimary,
      fontSize: 16,
    },
    multiline: { minHeight: 90 },
    photoWrap: {
      height: 160,
      borderRadius: 12,
      overflow: 'hidden',
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    photoEmpty: { alignItems: 'center', gap: 8 },
    photoEmptyText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
    photoUploading: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: 'rgba(10,10,15,0.55)',
    },
    photoEditBadge: {
      position: 'absolute',
      right: 10,
      bottom: 10,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: 'rgba(10,10,15,0.7)',
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    photoEditText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
    photoOverlayText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
    priceRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    currencyBadge: {
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      minWidth: 56,
      alignItems: 'center',
    },
    currencyBadgeText: { color: colors.textPrimary, fontSize: 14, fontWeight: '700' },
    chips: { gap: 8, paddingRight: 8 },
    chip: {
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 20,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.borderStrong,
    },
    chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
    chipTextActive: { color: colors.onPrimary },
    mapWrap: {
      height: 180,
      borderRadius: 12,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: colors.border,
    },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.dangerSurface,
      borderWidth: 1,
      borderColor: colors.dangerBorder,
      borderRadius: 10,
      padding: 12,
      marginTop: 16,
    },
    errorText: { color: colors.danger, fontSize: 14, flex: 1 },
  });
}
