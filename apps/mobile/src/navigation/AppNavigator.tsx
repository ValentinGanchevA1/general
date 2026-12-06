// apps/mobile/src/navigation/AppNavigator.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Linking, Text, TouchableOpacity, View } from 'react-native';
import { BrandLogo } from '@/components/Brand/BrandLogo';
import { useNexaLaunchInteractionsReady } from '@/components/Brand/NexaLaunchSurfaceContext';
import {
	DarkTheme,
	DefaultTheme,
	NavigationContainer,
	type NavigatorScreenParams,
	type Theme as NavigationTheme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator, type BottomTabBarButtonProps, type BottomTabNavigationOptions, type BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';

import { useAppTheme, type ThemeColors } from '@/theme';

import { MapScreen } from '@/screens/MapScreen';
import { DiscoverScreen } from '@/screens/DiscoverScreen';
import { PulseScreen } from '@/features/pulse/PulseScreen';
import { ProfileScreen } from '@/screens/ProfileScreen';
import { UserProfileScreen } from '@/screens/UserProfileScreen';
import { MutualFriendsScreen } from '@/screens/MutualFriendsScreen';
import { ProfileCreationScreen } from '@/screens/ProfileCreationScreen';
import { ProfileEditScreen } from '@/screens/ProfileEditScreen';
import { PhotosScreen } from '@/screens/PhotosScreen';
import { ChatScreen } from '@/screens/ChatScreen';
import { SettingsScreen } from '@/screens/SettingsScreen';
import { WorldFusionScreen } from '@/features/worldModes/WorldFusionScreen';
import { WorldModesScreen } from '@/features/worldModes/WorldModesScreen';
import { WorldSelectionScreen } from '@/features/worldModes/WorldSelectionScreen';
import { WORLD_MODES_ENABLED } from '@/features/worldModes/worldModes';
import { hydrateWorldMode } from '@/features/worldModes/worldModesSlice';
import { AlertComposerScreen } from '@/screens/AlertComposerScreen';
import { VerificationScreen } from '@/screens/VerificationScreen';
import EmailVerificationScreen from '@/screens/EmailVerificationScreen';
import { SubscriptionScreen } from '@/screens/SubscriptionScreen';
import { SocialLinkingScreen } from '@/screens/SocialLinkingScreen';
import { AchievementsScreen } from '@/screens/AchievementsScreen';
import { LeaderboardScreen } from '@/screens/LeaderboardScreen';
import { ChallengesScreen } from '@/screens/ChallengesScreen';
import { GiftsInboxScreen } from '@/screens/GiftsInboxScreen';
import { InteractionsScreen } from '@/screens/InteractionsScreen';
import VerificationIdScreen from '@/screens/VerificationIdScreen';
import { TrustCenterScreen } from '@/screens/TrustCenterScreen';
import { EventDetailScreen } from '@/screens/EventDetailScreen';
import { EventCreateScreen } from '@/screens/EventCreateScreen';
import { MarketplaceScreen } from '@/screens/MarketplaceScreen';
import { ListingDetailScreen } from '@/screens/ListingDetailScreen';
import { ListingCreateScreen } from '@/screens/ListingCreateScreen';
import { PlaceDetailScreen } from '@/screens/PlaceDetailScreen';
import { SavedPlacesScreen } from '@/screens/SavedPlacesScreen';
import { NotificationSettingsScreen } from '@/screens/NotificationSettingsScreen';
import { BlockedUsersScreen } from '@/screens/BlockedUsersScreen';
import { PrivacyScreen } from '@/screens/PrivacyScreen';
import { HelpScreen } from '@/screens/HelpScreen';
import { AboutScreen } from '@/screens/AboutScreen';
import { FriendsListScreen } from '@/screens/FriendsListScreen';
import { SuggestionsScreen } from '@/screens/SuggestionsScreen';
import type { AreaCategory, VerificationLevel } from '@g88/shared';
import { AuthScreen } from '@/screens/AuthScreen';
import { AgeEligibilityScreen } from '@/screens/AgeEligibilityScreen';
import { TermsAcceptanceScreen } from '@/screens/TermsAcceptanceScreen';
import { useAppDispatch, useAppSelector } from '@/hooks/redux';
import { restoreSession } from '@/features/auth/authSlice';
import { canEnterSocial, checkAgeEligibility } from '@/features/auth/ageEligibilitySlice';
import { canContinueWithTerms, checkUgcTermsAcceptance, deferTermsForSession } from '@/features/auth/termsAcceptanceSlice';
import { placeDeepLinkQueue } from '@/features/places/placeDeepLink';
import { registerPushToken, setupNotificationHandlers } from '@/lib/pushNotifications';
import { pingGamification } from '@/features/gamification/useGamification';
import { AmbientToastHost } from '@/components/AmbientToastHost';
import { AppAlertHost } from '@/components/AppAlertHost';
import { navigationIntegration } from '@/lib/sentry';
import { navigationRef } from './navigationRef';
import { openViaRef } from './openRootScreen';
import { takePendingPhoneVerify } from '@/services/pendingPhone';
import { NexaTabIcon } from './NexaTabIcon';
import { NEXA_TAB_VISUALS, isNexaMainTab, isNexaTabSelected, resolveConnectionsTabBadge } from './nexaTabIdentity';
import { nexaSpatialLensStore, type NexaSpatialLens } from '@/features/map/nexaSpatialLens.store';
import type { AccountStackParamList, CommerceStackParamList, EventsStackParamList, GamificationStackParamList, SocialStackParamList } from './stacks';

export type PulseFilter = 'for-you' | 'nearby' | 'events' | 'marketplace';
export type TabParamList = {
	Map: { focusMyPin?: boolean; focusUserId?: string; focusListingId?: string; focusLat?: number; focusLng?: number; openCreate?: boolean } | undefined;
	Experiences: undefined;
	Opportunities: undefined;
	Connections: undefined;
	Identity: undefined;
	/** Compatibility-only hidden routes for older push payloads and callers. */
	Discover: undefined;
	Pulse: { filter?: PulseFilter } | undefined;
	You: undefined;
};
export type RootStackParamList = {
	Auth: undefined;
	AgeEligibility: undefined;
	TermsAcceptance: undefined;
	ProfileCreation: undefined;
	WorldSelection: undefined;
	Main: NavigatorScreenParams<TabParamList> | undefined;
	Chat: { conversationId: string; otherUserName: string; requestPending?: boolean; otherUserId?: string; otherUserVerification?: VerificationLevel; otherUserIdVerified?: boolean };
	UserProfile: { userId: string; focus?: 'trust' | 'stats' | 'storyline' | 'photos' | 'bio' | 'mutual' };
	MutualFriends: { peerUserId: string; peerName?: string };
	PlaceDetail: { placeId: string };
	AlertComposer: { presetCategory?: AreaCategory; presetTag?: string };
	GiftsInbox: undefined;
	/** Compatibility fallback. New re-entry routes to Main → Connections. */
	Interactions: undefined;
	Gamification: NavigatorScreenParams<GamificationStackParamList>;
	Commerce: NavigatorScreenParams<CommerceStackParamList>;
	Account: NavigatorScreenParams<AccountStackParamList>;
	Social: NavigatorScreenParams<SocialStackParamList>;
	Events: NavigatorScreenParams<EventsStackParamList>;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();
const GamificationStack = createNativeStackNavigator<GamificationStackParamList>();
const CommerceStack = createNativeStackNavigator<CommerceStackParamList>();
const AccountStack = createNativeStackNavigator<AccountStackParamList>();
const SocialStack = createNativeStackNavigator<SocialStackParamList>();
const EventsStack = createNativeStackNavigator<EventsStackParamList>();
export { navigationRef };

function useStackScreenOptions() {
	const { colors } = useAppTheme();
	return { headerStyle: { backgroundColor: colors.bg }, headerTintColor: colors.textPrimary, headerTitleStyle: { color: colors.textPrimary }, contentStyle: { backgroundColor: colors.bg } } as const;
}

function GamificationNavigator(): React.JSX.Element {
	const screenOptions = useStackScreenOptions();
	return <GamificationStack.Navigator screenOptions={screenOptions}><GamificationStack.Screen name="Challenges" component={ChallengesScreen} /><GamificationStack.Screen name="Leaderboard" component={LeaderboardScreen} /><GamificationStack.Screen name="Achievements" component={AchievementsScreen} /></GamificationStack.Navigator>;
}
function CommerceNavigator(): React.JSX.Element {
	const screenOptions = useStackScreenOptions();
	return <CommerceStack.Navigator screenOptions={screenOptions}><CommerceStack.Screen name="Marketplace" component={MarketplaceScreen} /><CommerceStack.Screen name="ListingDetail" component={ListingDetailScreen} /><CommerceStack.Screen name="ListingCreate" component={ListingCreateScreen} /></CommerceStack.Navigator>;
}
function AccountNavigator(): React.JSX.Element {
	const screenOptions = useStackScreenOptions();
	return <AccountStack.Navigator screenOptions={screenOptions}>
		<AccountStack.Screen name="Settings" component={SettingsScreen} />
		<AccountStack.Screen name="WorldModes" component={WorldModesScreen} options={{ headerShown: false }} />
		{WORLD_MODES_ENABLED ? <AccountStack.Screen name="WorldFusion" component={WorldFusionScreen} options={{ headerShown: false }} /> : null}
		<AccountStack.Screen name="TrustCenter" component={TrustCenterScreen} options={{ headerShown: false, title: 'Trust' }} />
		<AccountStack.Screen name="Privacy" component={PrivacyScreen} /><AccountStack.Screen name="Help" component={HelpScreen} /><AccountStack.Screen name="About" component={AboutScreen} /><AccountStack.Screen name="NotificationSettings" component={NotificationSettingsScreen} /><AccountStack.Screen name="BlockedUsers" component={BlockedUsersScreen} /><AccountStack.Screen name="Verification" component={VerificationScreen} />
		<AccountStack.Screen name="EmailVerification" component={EmailVerificationScreen} options={{ title: 'Verify email', presentation: 'modal' }} />
		<AccountStack.Screen name="VerificationId" options={{ headerShown: false, title: 'ID Verification', presentation: 'modal' }}>{() => <VerificationIdScreen />}</AccountStack.Screen>
		<AccountStack.Screen name="Subscription" component={SubscriptionScreen} /><AccountStack.Screen name="SocialLinking" component={SocialLinkingScreen} />
		<AccountStack.Screen name="ProfileEdit" component={ProfileEditScreen} options={{ headerShown: false, title: 'Edit profile' }} /><AccountStack.Screen name="Photos" component={PhotosScreen} />
		<AccountStack.Screen name="SavedPlaces" component={SavedPlacesScreen} options={{ headerShown: false, title: 'Saved places' }} />
	</AccountStack.Navigator>;
}
function SocialNavigator(): React.JSX.Element {
	const screenOptions = useStackScreenOptions();
	return <SocialStack.Navigator screenOptions={screenOptions}><SocialStack.Screen name="FriendsList" component={FriendsListScreen} options={{ headerShown: false, title: 'Friends' }} /><SocialStack.Screen name="Suggestions" component={SuggestionsScreen} options={{ headerShown: false, title: 'Suggestions' }} /></SocialStack.Navigator>;
}
function EventsNavigator(): React.JSX.Element {
	const screenOptions = useStackScreenOptions();
	return <EventsStack.Navigator screenOptions={screenOptions}><EventsStack.Screen name="EventDetail" component={EventDetailScreen} /><EventsStack.Screen name="EventCreate" component={EventCreateScreen} /></EventsStack.Navigator>;
}

/** Direct deep links to lens destinations resolve to the single existing Map surface. */
function MapLensRedirectScreen({ lens }: Readonly<{ lens: 'experiences' | 'opportunities' }>): React.JSX.Element {
  const navigation = useNavigation<BottomTabNavigationProp<TabParamList>>();
  useFocusEffect(useCallback(() => {
    nexaSpatialLensStore.set(lens);
    navigation.navigate('Map');
  }, [lens, navigation]));
  return <View style={{ flex: 1 }} accessibilityLabel="Opening map lens" />;
}

function ExperiencesLens(): React.JSX.Element {
  return <MapLensRedirectScreen lens="experiences" />;
}

function OpportunitiesLens(): React.JSX.Element {
  return <MapLensRedirectScreen lens="opportunities" />;
}

/** Preserve a real selected-state for accessibility even when Map hosts the active lens. */
function NexaTabBarButton({
  selected,
  accessibilityState,
  accessibilityLabel,
  children,
  onPress,
  onLongPress,
  style,
  testID,
}: Readonly<BottomTabBarButtonProps & { selected: boolean }>): React.JSX.Element {
  return (
    <TouchableOpacity
      accessibilityRole="tab"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ ...accessibilityState, selected }}
      onPress={onPress}
      onLongPress={onLongPress ?? undefined}
      style={style}
      activeOpacity={0.85}
      testID={testID}
    >
      {children}
    </TouchableOpacity>
  );
}

type SpatialLensTab = Extract<NexaSpatialLens, 'experiences' | 'opportunities'>;

/** Prevent hidden compatibility routes from occupying accessible tab targets. */
function hiddenTabBarButton(): null {
  return null;
}

/** A lens selects content on the existing Map instead of mounting another map. */
function createLensTabListeners(lens: SpatialLensTab) {
  return ({ navigation }: { navigation: BottomTabNavigationProp<TabParamList> }) => ({
    tabPress: (event: { preventDefault: () => void }): void => {
      event.preventDefault();
      nexaSpatialLensStore.set(lens);
      navigation.navigate('Map');
    },
  });
}

const experiencesListeners = createLensTabListeners('experiences');
const opportunitiesListeners = createLensTabListeners('opportunities');

/** Build a separate accessibility/visual contract for visible and legacy routes. */
function createMainTabOptions(
  routeName: keyof TabParamList,
  colors: ThemeColors,
  selectedLens: NexaSpatialLens,
  mapHostActive: boolean,
): BottomTabNavigationOptions {
  const common: BottomTabNavigationOptions = {
    headerShown: false,
    lazy: true,
    freezeOnBlur: true,
    tabBarHideOnKeyboard: true,
    tabBarStyle: {
      backgroundColor: colors.canvas,
      borderTopColor: colors.borderSubtle,
      borderTopWidth: 1,
      minHeight: 68,
      paddingTop: 6,
      paddingBottom: 6,
      elevation: 8,
    },
    tabBarInactiveTintColor: colors.textTertiary,
  };

  if (!isNexaMainTab(routeName)) {
    return {
      ...common,
      tabBarItemStyle: { display: 'none' },
      tabBarButton: hiddenTabBarButton,
    };
  }

  const visual = NEXA_TAB_VISUALS[routeName];
  const activeTint = visual.tone === 'discovery' ? colors.discovery : colors.actionPrimary;
  const isSelected = (focused: boolean): boolean =>
    isNexaTabSelected(routeName, selectedLens, mapHostActive, focused);

  return {
    ...common,
    tabBarItemStyle: { minWidth: 44 },
    tabBarButton: (props) => (
      <NexaTabBarButton
        {...props}
        selected={isSelected(props.accessibilityState?.selected === true)}
      />
    ),
    tabBarActiveTintColor: activeTint,
    tabBarAccessibilityLabel: visual.accessibilityLabel,
    tabBarLabel: ({ focused }) => (
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        style={{
          color: isSelected(focused) ? activeTint : colors.textTertiary,
          textAlign: 'center',
          fontSize: 10,
          fontWeight: '700',
          marginTop: 2,
        }}
      >
        {visual.label}
      </Text>
    ),
    tabBarIcon: ({ focused }) => (
      <NexaTabIcon tab={routeName} focused={isSelected(focused)} />
    ),
  };
}

function MainTabs(): React.JSX.Element {
  const { colors } = useAppTheme();
  const selectedLens = useSyncExternalStore(
    nexaSpatialLensStore.subscribe,
    nexaSpatialLensStore.getSnapshot,
  );
  const chatUnread = useAppSelector((state) =>
    state.chat.conversations.reduce((sum, conv) => sum + (conv.unreadCount ?? 0), 0),
  );
  const friendPending = useAppSelector((state) => state.friends.pendingCount);
  const connectionsBadge = resolveConnectionsTabBadge(chatUnread, friendPending);
  const connectionsBadgeStyle = {
    backgroundColor: colors.actionPrimary,
    color: colors.onPrimary,
    fontSize: 10,
    fontWeight: '800' as const,
    minWidth: 18,
    height: 18,
    lineHeight: 18,
  };

  return (
    <Tab.Navigator
      screenOptions={({ route, navigation }) => {
        const navigationState = navigation.getState();
        const mapHostActive =
          navigationState.routes[navigationState.index]?.name === 'Map';
        return createMainTabOptions(route.name, colors, selectedLens, mapHostActive);
      }}
    >
      <Tab.Screen
        name="Map"
        component={MapScreen}
        listeners={{ tabPress: () => nexaSpatialLensStore.set('map') }}
      />
      <Tab.Screen
        name="Experiences"
        component={ExperiencesLens}
        listeners={experiencesListeners}
      />
      <Tab.Screen
        name="Opportunities"
        component={OpportunitiesLens}
        listeners={opportunitiesListeners}
      />
      <Tab.Screen
        name="Connections"
        component={InteractionsScreen}
        options={
          connectionsBadge == null
            ? {}
            : { tabBarBadge: connectionsBadge, tabBarBadgeStyle: connectionsBadgeStyle }
        }
      />
      <Tab.Screen name="Identity" component={ProfileScreen} />
      <Tab.Screen name="Discover" component={DiscoverScreen} />
      <Tab.Screen name="Pulse" component={PulseScreen} />
      <Tab.Screen name="You" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

function buildNavigationTheme(colors: ThemeColors, dark: boolean): NavigationTheme {
	const base = dark ? DarkTheme : DefaultTheme;
	return { ...base, dark, colors: { ...base.colors, primary: colors.primary, background: colors.bg, card: colors.surface, text: colors.textPrimary, border: colors.border, notification: colors.danger } };
}

function TermsAcceptanceBanner({ colors, onPress }: Readonly<{ colors: ThemeColors; onPress: () => void }>): React.JSX.Element {
	return (
		<View style={{ position: 'absolute', top: 48, left: 16, right: 16, zIndex: 20, elevation: 20 }}>
			<TouchableOpacity
				accessibilityRole="button"
				accessibilityLabel="Review Terms before creating or uploading content"
				style={{ minHeight: 44, borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 }}
				onPress={onPress}
			>
				<Text style={{ color: colors.textPrimary, textAlign: 'center', fontWeight: '600' }}>
					Accept Terms before posting or sending content
				</Text>
			</TouchableOpacity>
		</View>
	);
}

export function AppNavigator(): React.JSX.Element {
	const { colors: themeColors, scheme } = useAppTheme();
	const dispatch = useAppDispatch();
	const user = useAppSelector((s) => s.auth.user);
	const userId = user?.id ?? null;
	const restoring = useAppSelector((s) => s.auth.restoring);
	const profileSetupComplete = useAppSelector((s) => s.auth.profileSetupComplete);
	const ageGate = useAppSelector((s) => s.ageEligibility);
	const ageReady = canEnterSocial(userId, ageGate);
	const termsGate = useAppSelector((s) => s.termsAcceptance);
	const termsReady = canContinueWithTerms(userId, termsGate);
	const termsDeferred = termsGate.deferredForSession;
	const worldModes = useAppSelector((s) => s.worldModes);
	const launchInteractionsReady = useNexaLaunchInteractionsReady();
	const prevUserRef = useRef<string | null>(null);
	const [readyNavigation, setReadyNavigation] = useState<typeof navigationRef.current>(null);
	const isNavigationReady = useCallback(
		() => readyNavigation !== null && readyNavigation === navigationRef.current && navigationRef.isReady(),
		[readyNavigation],
	);
	const onNavigationReady = useCallback(() => {
		setReadyNavigation(navigationRef.current);
		navigationIntegration.registerNavigationContainer(navigationRef);
	}, []);
	const pendingPlaceDeepLinkId = useSyncExternalStore(
		placeDeepLinkQueue.subscribe,
		placeDeepLinkQueue.getSnapshot,
		placeDeepLinkQueue.getSnapshot,
	);
	const navigationTheme = useMemo(() => buildNavigationTheme(themeColors, scheme === 'dark'), [themeColors, scheme]);

	useEffect(() => { void dispatch(restoreSession()); }, [dispatch]);
	useEffect(() => {
		if (!userId || restoring || (ageGate.userId === userId && ageGate.phase !== 'idle')) return;
		void dispatch(checkAgeEligibility(userId));
	}, [dispatch, userId, restoring, ageGate.userId, ageGate.phase]);
	useEffect(() => {
		if (!userId || restoring || !ageReady || (termsGate.userId === userId && termsGate.phase !== 'idle')) return;
		void dispatch(checkUgcTermsAcceptance(userId));
	}, [dispatch, userId, restoring, ageReady, termsGate.userId, termsGate.phase]);
	useEffect(() => {
		if (!userId || !ageReady || !isNavigationReady() || navigationRef.getCurrentRoute()?.name !== 'TermsAcceptance') return;
		if (termsReady) {
			if (profileSetupComplete) navigationRef.navigate('Main');
			else navigationRef.navigate('ProfileCreation');
		} else if (termsDeferred) {
			navigationRef.navigate('Main');
		}
	}, [isNavigationReady, userId, ageReady, termsReady, termsDeferred, profileSetupComplete]);
	useEffect(() => {
		if (WORLD_MODES_ENABLED && userId && ageReady && termsReady && !restoring) {
			void dispatch(hydrateWorldMode(userId));
		}
	}, [dispatch, userId, ageReady, termsReady, restoring]);
	useEffect(() => {
		let active = true;
		const acceptUrl = (url: string | null): void => {
			if (!active || url == null) return;
			placeDeepLinkQueue.enqueueUrl(url);
		};
		void Linking.getInitialURL().then(acceptUrl).catch(() => undefined);
		const subscription = Linking.addEventListener('url', ({ url }) => acceptUrl(url));
		return () => {
			active = false;
			subscription.remove();
		};
	}, []);
	useEffect(() => {
		if (!userId || !ageReady || !termsReady || !profileSetupComplete || pendingPlaceDeepLinkId == null || !isNavigationReady()) return;
		openViaRef('PlaceDetail', { placeId: pendingPlaceDeepLinkId });
		placeDeepLinkQueue.clear(pendingPlaceDeepLinkId);
	}, [isNavigationReady, pendingPlaceDeepLinkId, ageReady, termsReady, profileSetupComplete, userId]);
	useEffect(() => { if (!userId || !ageReady || !termsReady) return; return setupNotificationHandlers((screen, params) => { openViaRef(screen as Parameters<typeof openViaRef>[0], params); }); }, [userId, ageReady, termsReady]);
	useEffect(() => { if (!userId) prevUserRef.current = null; if (!launchInteractionsReady || !ageReady || !termsReady) return; if (userId && prevUserRef.current !== userId) { prevUserRef.current = userId; void registerPushToken(); void pingGamification(); } }, [launchInteractionsReady, userId, ageReady, termsReady]);
	useEffect(() => { if (!launchInteractionsReady || !userId || !ageReady || !termsReady || restoring) return; let cancelled = false; const t = setTimeout(() => { void (async () => { const phone = await takePendingPhoneVerify(); if (cancelled || !phone) return; openViaRef('Verification', { initialPhone: phone }); })(); }, 700); return () => { cancelled = true; clearTimeout(t); }; }, [launchInteractionsReady, userId, ageReady, termsReady, restoring]);
	if (restoring && user === null) return <View style={{ flex: 1, backgroundColor: themeColors.bg, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel="Loading" accessibilityRole="progressbar"><BrandLogo size={120} /></View>;
	const worldModeHydratedForUser = ageReady && termsReady && userId != null && worldModes.ownerId === userId && worldModes.hydrated;
	if (userId && ageReady && termsReady && profileSetupComplete && WORLD_MODES_ENABLED && !worldModeHydratedForUser) {
		return <View style={{ flex: 1, backgroundColor: themeColors.bg, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel="Loading your NEXUS preferences" accessibilityRole="progressbar"><BrandLogo size={120} /></View>;
	}
	const renderTermsAcceptance = (): React.JSX.Element => (
		<TermsAcceptanceScreen onContinueWithoutPosting={() => dispatch(deferTermsForSession())} />
	);
	return <View style={{ flex: 1 }}><NavigationContainer ref={navigationRef} theme={navigationTheme} onReady={onNavigationReady}><BottomSheetModalProvider>
		<Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: themeColors.bg } }}>
			{user ? (ageReady ? (termsReady || termsDeferred ? <>{!profileSetupComplete ? <Stack.Screen name="ProfileCreation" component={ProfileCreationScreen} /> : null}{profileSetupComplete && WORLD_MODES_ENABLED && worldModes.firstRunPending ? <Stack.Screen name="WorldSelection" component={WorldSelectionScreen} /> : null}<Stack.Screen name="Main" component={MainTabs} /><Stack.Screen name="Chat" component={ChatScreen} /><Stack.Screen name="AlertComposer" component={AlertComposerScreen} /><Stack.Screen name="UserProfile" component={UserProfileScreen} /><Stack.Screen name="MutualFriends" component={MutualFriendsScreen} options={{ headerShown: false }} /><Stack.Screen name="PlaceDetail" component={PlaceDetailScreen} /><Stack.Screen name="GiftsInbox" component={GiftsInboxScreen} /><Stack.Screen name="Interactions" component={InteractionsScreen} options={{ headerShown: false }} /><Stack.Screen name="Gamification" component={GamificationNavigator} options={{ headerShown: false }} /><Stack.Screen name="Commerce" component={CommerceNavigator} options={{ headerShown: false }} /><Stack.Screen name="Account" component={AccountNavigator} options={{ headerShown: false }} /><Stack.Screen name="Social" component={SocialNavigator} options={{ headerShown: false }} /><Stack.Screen name="Events" component={EventsNavigator} options={{ headerShown: false }} /><Stack.Screen name="TermsAcceptance">{renderTermsAcceptance}</Stack.Screen></> : <Stack.Screen name="TermsAcceptance">{renderTermsAcceptance}</Stack.Screen>) : <Stack.Screen name="AgeEligibility" component={AgeEligibilityScreen} />) : <Stack.Screen name="Auth" component={AuthScreen} />}
		</Stack.Navigator>{user && ageReady ? <AmbientToastHost /> : null}<AppAlertHost />
	</BottomSheetModalProvider></NavigationContainer>{user && ageReady && termsDeferred && !termsReady ? <TermsAcceptanceBanner colors={themeColors} onPress={() => {
		if (isNavigationReady()) navigationRef.navigate('TermsAcceptance');
	}} /> : null}</View>;
}
