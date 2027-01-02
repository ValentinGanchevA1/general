import { useLanguage } from '@/i18n/useLanguage';
import { hydrateWorldFusion } from '@/features/worldModes/worldFusionSlice';
// apps/mobile/src/navigation/AppNavigator.tsx
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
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
import { ProfileCreationScreen, MandatoryWorldWalkthrough } from '@/screens/ProfileCreationScreen';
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
import { restoreSession, logout } from '@/features/auth/authSlice';
import { fetchProfile } from '@/features/profile/profileSlice';
import { MANY_WORLDS_WALKTHROUGH_ENABLED } from '@/features/onboarding/walkthrough';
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
		<AccountStack.Screen name="WorldFusion" component={WorldFusionScreen} options={{ headerShown: false }} />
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
  const { t: translate } = useLanguage();
  const navigation = useNavigation<BottomTabNavigationProp<TabParamList>>();
  useFocusEffect(useCallback(() => {
    nexaSpatialLensStore.set(lens);
    navigation.navigate('Map');
  }, [lens, navigation]));
  return <View style={{ flex: 1 }} accessibilityLabel={translate("Opening map lens")} />;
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
  t: (source: string) => string,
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
    tabBarAccessibilityLabel: t(visual.accessibilityLabel),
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
        {t(visual.label)}
      </Text>
    ),
    tabBarIcon: ({ focused }) => (
      <NexaTabIcon tab={routeName} focused={isSelected(focused)} />
    ),
  };
}

function MainTabs(): React.JSX.Element {
  const { t } = useLanguage();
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
        initialRouteName="Map"
      screenOptions={({ route, navigation }) => {
        const navigationState = navigation.getState();
        const mapHostActive =
          navigationState.routes[navigationState.index]?.name === 'Map';
        return createMainTabOptions(route.name, colors, selectedLens, mapHostActive, t);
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
  const { t: translate } = useLanguage();
	return (
		<View style={{ position: 'absolute', top: 48, left: 16, right: 16, zIndex: 20, elevation: 20 }}>
			<TouchableOpacity
				accessibilityRole="button"
				accessibilityLabel={translate("Review Terms before creating or uploading content")}
				style={{ minHeight: 44, borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 }}
				onPress={onPress}
			>
				<Text style={{ color: colors.textPrimary, textAlign: 'center', fontWeight: '600' }}>
					{translate("Accept Terms before posting or sending content")}</Text>
			</TouchableOpacity>
		</View>
	);
}

export function AppNavigator(): React.JSX.Element {
  const { t: translate } = useLanguage();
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
	const termsDeferred = termsGate.userId === userId && termsGate.deferredForSession;
	const sessionGeneration = useAppSelector((s) => s.auth.sessionGeneration);
	// A lens belongs to one signed-in session, including when the same user returns.
	useLayoutEffect(() => {
		nexaSpatialLensStore.set('map');
	}, [userId, sessionGeneration]);
	const worldModes = useAppSelector((s) => s.worldModes);
	const launchInteractionsReady = useNexaLaunchInteractionsReady();
	const [profileRetry, setProfileRetry] = useState(0);
	const profileOwner = !restoring && ageReady && termsReady ? userId : null;
	// Each eligibility interval gets a fresh request, including re-entry with the same account.
	const request = useMemo(() => profileOwner ? { owner: profileOwner, retry: profileRetry, sessionGeneration } : null,
		[profileOwner, profileRetry, sessionGeneration]);
	const [verification, setVerification] = useState<{ request: NonNullable<typeof request>; valid: boolean } | null>(null);
	const current = verification?.request === request ? verification : null;
	const profileError = current?.valid === false;
	const profileCheckedFor = current?.valid ? current.request.owner : null;
	const setupPending = termsReady &&
		(profileCheckedFor !== userId || !profileSetupComplete);

	// Remember an explicit decision only for the session that displayed it.
	const [checkedAccount, setCheckedAccount] = useState<string | null>(null);
	const requiresDecision = (ageGate.userId === userId && ageGate.phase === 'required') ||
		(termsGate.userId === userId && termsGate.phase === 'required');
	const condensed = !!userId && (requiresDecision || checkedAccount === userId);
	const decisionOwner = condensed ? userId : null;
	if (checkedAccount !== decisionOwner) setCheckedAccount(decisionOwner);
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
	// Verify the current account's server profile before the initial Map mount,
	// including re-login after an interrupted new-account walkthrough.
	useEffect(() => {
		if (!request) return;
		let active = true;
		void dispatch(fetchProfile()).unwrap().then((profile) => {
			if (active) setVerification({ request, valid: profile.id === request.owner && typeof profile.profileComplete === 'boolean' });
		}).catch(() => {
			if (active) setVerification({ request, valid: false });
		});
		return () => { active = false; };
	}, [dispatch, request]);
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
		if (userId && ageReady && termsReady && !restoring) {
			void dispatch(hydrateWorldMode(userId));
			void dispatch(hydrateWorldFusion(userId));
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
		if (!userId || !ageReady || !termsReady || !profileSetupComplete || setupPending || pendingPlaceDeepLinkId == null || !isNavigationReady()) return;
		openViaRef('PlaceDetail', { placeId: pendingPlaceDeepLinkId });
		placeDeepLinkQueue.clear(pendingPlaceDeepLinkId);
	}, [isNavigationReady, pendingPlaceDeepLinkId, ageReady, termsReady, profileSetupComplete, setupPending, userId]);
	useEffect(() => { if (!userId || !ageReady || !termsReady || setupPending) return; return setupNotificationHandlers((screen, params) => { openViaRef(screen as Parameters<typeof openViaRef>[0], params); }); }, [userId, ageReady, termsReady, setupPending]);
	useEffect(() => { if (!userId) prevUserRef.current = null; if (!launchInteractionsReady || !ageReady || !termsReady || setupPending) return; if (userId && prevUserRef.current !== userId) { prevUserRef.current = userId; void registerPushToken(); void pingGamification(); } }, [launchInteractionsReady, userId, ageReady, termsReady, setupPending]);
	useEffect(() => {
		if (!launchInteractionsReady || !userId || !ageReady || !termsReady || restoring ||
			!profileSetupComplete || setupPending) return;
		let cancelled = false;
		const timer = setTimeout(() => {
			void (async () => {
				const phone = await takePendingPhoneVerify();
				if (!cancelled && phone) openViaRef('Verification', { initialPhone: phone });
			})();
		}, 700);
		return () => { cancelled = true; clearTimeout(timer); };
	}, [launchInteractionsReady, userId, ageReady, termsReady, restoring, profileSetupComplete, setupPending]);
	if (restoring && user === null) return <View style={{ flex: 1, backgroundColor: themeColors.bg, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel={translate("Loading")} accessibilityRole="progressbar"><BrandLogo size={120} /></View>;
	const worldModeHydratedForUser = ageReady && termsReady && userId != null && worldModes.ownerId === userId && worldModes.hydrated;
	if (userId && ageReady && termsReady && profileSetupComplete && WORLD_MODES_ENABLED && !worldModeHydratedForUser) {
		return <View style={{ flex: 1, backgroundColor: themeColors.bg, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel={translate("Loading your NEXUS preferences")} accessibilityRole="progressbar"><BrandLogo size={120} /></View>;
	}
	if (userId && ageReady && termsReady && profileCheckedFor !== userId) {
		return <View style={{ flex: 1, backgroundColor: themeColors.bg, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
			<BrandLogo size={120} />
			<Text style={{ color: themeColors.textPrimary }}>{profileError ? translate("Could not verify your profile.") : translate("Loading your NEXUS profile")}</Text>
			{profileError ? <TouchableOpacity accessibilityRole="button" onPress={() => setProfileRetry((count) => count + 1)}><Text style={{ color: themeColors.textPrimary, padding: 20 }}>{translate("Try again")}</Text></TouchableOpacity> : null}
			<TouchableOpacity accessibilityRole="button" onPress={() => void dispatch(logout())}><Text style={{ color: themeColors.textPrimary, padding: 20 }}>{translate("Sign out")}</Text></TouchableOpacity>
		</View>;
	}
	const renderSetup = (): React.JSX.Element => MANY_WORLDS_WALKTHROUGH_ENABLED
		? <MandatoryWorldWalkthrough key={userId} condensed={condensed} />
		: <ProfileCreationScreen key={userId} condensed={condensed} />;
	// Keep both decisions on the same account screen. Terms are mounted only
	// after eligibility is confirmed for this user, never while age is pending.
	const renderAccountChecks = (): React.JSX.Element => (
		<View key={userId} style={{ flex: 1, backgroundColor: themeColors.canvas }}>
			<View style={{ paddingHorizontal: 24, paddingTop: 32, paddingBottom: 8 }}>
				<Text accessibilityRole="header" style={{ fontWeight: '600', color: themeColors.textPrimary }}>
					{profileSetupComplete ? translate("Account checks") : '2 / 3  ·  Account checks'}
				</Text>
				<Text accessibilityLiveRegion="polite" style={{ marginTop: 6, color: themeColors.textSecondary }}>
					{ageReady ? translate("Age confirmed  ·  Terms of Service") : translate("Age verification")}
				</Text>
			</View>
			{ageReady
				? <TermsAcceptanceScreen onContinueWithoutPosting={() => dispatch(deferTermsForSession())} />
				: <AgeEligibilityScreen />}
		</View>
	);
	const renderTermsAcceptance = (): React.JSX.Element => (
		<TermsAcceptanceScreen onContinueWithoutPosting={() => dispatch(deferTermsForSession())} />
	);
	return <View style={{ flex: 1 }}><NavigationContainer ref={navigationRef} theme={navigationTheme} onReady={onNavigationReady}><BottomSheetModalProvider>
		<Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: themeColors.bg } }}>
			{user ? (ageReady && (termsReady || termsDeferred) ? (setupPending ? <Stack.Screen name="ProfileCreation">{renderSetup}</Stack.Screen> : <><Stack.Screen name="Main" component={MainTabs} />{termsReady && profileSetupComplete && WORLD_MODES_ENABLED && worldModes.firstRunPending ? <Stack.Screen name="WorldSelection" component={WorldSelectionScreen} /> : null}<Stack.Screen name="Chat" component={ChatScreen} /><Stack.Screen name="AlertComposer" component={AlertComposerScreen} /><Stack.Screen name="UserProfile" component={UserProfileScreen} /><Stack.Screen name="MutualFriends" component={MutualFriendsScreen} options={{ headerShown: false }} /><Stack.Screen name="PlaceDetail" component={PlaceDetailScreen} /><Stack.Screen name="GiftsInbox" component={GiftsInboxScreen} /><Stack.Screen name="Interactions" component={InteractionsScreen} options={{ headerShown: false }} /><Stack.Screen name="Gamification" component={GamificationNavigator} options={{ headerShown: false }} /><Stack.Screen name="Commerce" component={CommerceNavigator} options={{ headerShown: false }} /><Stack.Screen name="Account" component={AccountNavigator} options={{ headerShown: false }} /><Stack.Screen name="Social" component={SocialNavigator} options={{ headerShown: false }} /><Stack.Screen name="Events" component={EventsNavigator} options={{ headerShown: false }} /><Stack.Screen name="TermsAcceptance">{renderTermsAcceptance}</Stack.Screen></>) : <Stack.Screen name="AgeEligibility">{renderAccountChecks}</Stack.Screen>) : <Stack.Screen name="Auth" component={AuthScreen} />}
		</Stack.Navigator>{user && ageReady ? <AmbientToastHost /> : null}<AppAlertHost />
	</BottomSheetModalProvider></NavigationContainer>{user && ageReady && termsDeferred && !termsReady ? <TermsAcceptanceBanner colors={themeColors} onPress={() => {
		if (isNavigationReady()) navigationRef.navigate('TermsAcceptance');
	}} /> : null}</View>;
}
