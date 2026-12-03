// Nested stack param lists — grouped by product pillar.
// Root mounts each as a single Stack.Screen; use openRootScreen() from outside.

import type { NavigatorScreenParams } from '@react-navigation/native';
import type { LatLng, MarketplaceKind } from '@g88/shared';

export type GamificationStackParamList = {
  Challenges: undefined;
  Leaderboard: undefined;
  Achievements: undefined;
};

export type CommerceStackParamList = {
  Marketplace: undefined;
  ListingDetail: { listingId: string };
  ListingCreate:
    | {
        mode?: 'sell' | 'buy';
        marketplaceKind?: MarketplaceKind;
        initialLocation?: LatLng;
      }
    | undefined;
};

/** Settings / verification / legal + self-owned private collections. */
export type AccountStackParamList = {
  Settings: undefined;
  WorldModes: undefined;
  WorldFusion: undefined;
  Privacy: undefined;
  Help: undefined;
  About: undefined;
  NotificationSettings: undefined;
  BlockedUsers: undefined;
  TrustCenter: { focusStep?: 'email' | 'phone' | 'id' | 'social' } | undefined;
  Verification: { initialPhone?: string } | undefined;
  EmailVerification: undefined;
  VerificationId: undefined;
  Subscription: undefined;
  SocialLinking: undefined;
  ProfileEdit: { focus?: 'dating' } | undefined;
  Photos: undefined;
  SavedPlaces: undefined;
};

/** Friends graph — Profile / map CTAs, not Settings. */
export type SocialStackParamList = {
  FriendsList: undefined;
  Suggestions: undefined;
};

export type EventsStackParamList = {
  EventDetail: { eventId: string; entry?: 'portal' };
  EventCreate: { initialLocation?: LatLng } | undefined;
};

export type NestedStackName =
  | 'Gamification'
  | 'Commerce'
  | 'Account'
  | 'Social'
  | 'Events';

export type NestedStackParams = {
  Gamification: NavigatorScreenParams<GamificationStackParamList>;
  Commerce: NavigatorScreenParams<CommerceStackParamList>;
  Account: NavigatorScreenParams<AccountStackParamList>;
  Social: NavigatorScreenParams<SocialStackParamList>;
  Events: NavigatorScreenParams<EventsStackParamList>;
};
