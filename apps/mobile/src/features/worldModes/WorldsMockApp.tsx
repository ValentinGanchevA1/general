import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Button, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import BootSplash from 'react-native-bootsplash';
import type { EventMeta } from '@g88/shared';

import { nexaMapFilterIntentStore } from '@/features/map/nexaMapFilterIntent.store';
import { nexaSpatialLensStore } from '@/features/map/nexaSpatialLens.store';
import { PortalEventPreview } from '@/features/portals/PortalEventPreview';
import { useAppSelector } from '@/hooks/redux';
import type { RootStackParamList } from '@/navigation/AppNavigator';
import { navigationRef } from '@/navigation/navigationRef';
import { ThemeProvider, useAppTheme } from '@/theme';
import { WorldFusionScreen } from './WorldFusionScreen';
import { WorldModesScreen } from './WorldModesScreen';
import { WorldSelectionScreen } from './WorldSelectionScreen';
import { markWorldSelectionPending } from './worldModeStorage';
import worldModes, { clearWorldMode, hydrateWorldMode } from './worldModesSlice';
import worldFusion from './worldFusionSlice';
import { WORLD_MODES } from './worldModes';

const userId = 'many-worlds-offline-tester';
const mockStore = configureStore({
  reducer: { auth: () => ({ user: { id: userId } }), worldModes, worldFusion },
});
type MockRoutes = Pick<RootStackParamList, 'Main'> & {
  FirstRun: undefined;
  WorldModes: undefined;
  WorldFusion: undefined;
};
const Stack = createNativeStackNavigator<MockRoutes>();
const event: EventMeta = {
  title: 'Sea Garden Meetup',
  coverUrl: null,
  startsAt: '2030-06-12T18:00:00.000Z',
  attendeeCount: 4,
  capacity: 10,
  hostDisplayName: 'Demo host',
};

function MockMap({ navigation }: NativeStackScreenProps<MockRoutes, 'Main'>): React.JSX.Element {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [portal, setPortal] = useState<'closed' | 'preview' | 'detail'>('closed');
  const [going, setGoing] = useState(false);
  const [shared, setShared] = useState(false);
  const [filter, setFilter] = useState(false);
  const [resetFailed, setResetFailed] = useState(false);
  const world = useAppSelector((state) => state.worldModes.selectedId);
  const lens = useSyncExternalStore(nexaSpatialLensStore.subscribe, nexaSpatialLensStore.getSnapshot);

  useEffect(() => {
    nexaMapFilterIntentStore.publish(filter);
    return () => nexaMapFilterIntentStore.reset();
  }, [filter]);

  const replaySelection = async (): Promise<void> => {
    try {
      await markWorldSelectionPending(userId);
      mockStore.dispatch(clearWorldMode());
      await mockStore.dispatch(hydrateWorldMode(userId)).unwrap();
    } catch {
      setResetFailed(true);
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }]}
    >
      <Text style={[styles.title, { color: colors.textPrimary }]}>MANY WORLDS</Text>
      <Text style={{ color: colors.textSecondary }}>Offline test data · {WORLD_MODES[world].label}</Text>
      <View style={styles.map}>
        <Text style={styles.mapLabel}>Placeholder map · {lens}</Text>
        <Button title="Sea Garden portal" onPress={() => setPortal('preview')} />
      </View>
      <View style={styles.row}>
        <Text style={{ color: colors.textPrimary }}>Manual map filter</Text>
        <Switch accessibilityLabel="Manual map filter" value={filter} onValueChange={setFilter} />
      </View>
      <Button title="Choose a World" onPress={() => navigation.navigate('WorldModes')} />
      <Button title="Open World Fusion" onPress={() => navigation.navigate('WorldFusion')} />
      <Button title="Replay first-run selection" onPress={() => { void replaySelection(); }} />
      {resetFailed && <Text style={{ color: colors.textPrimary }}>Could not reset the local selection.</Text>}
      {portal === 'detail' && (
        <View style={styles.content}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>{event.title}</Text>
          <Text style={{ color: colors.textPrimary }}>{going ? 'Mock RSVP confirmed for this session.' : 'You have not RSVP’d.'}</Text>
          <Button title={going ? 'Cancel mock RSVP' : 'Confirm mock RSVP'} onPress={() => setGoing(!going)} />
          <Button title={shared ? 'Mock share recorded' : 'Share to mock Pulse'} disabled={!going || shared} onPress={() => setShared(true)} />
          <Button title="Back to Portal preview" onPress={() => setPortal('preview')} />
        </View>
      )}
      {portal === 'preview' && (
        <PortalEventPreview meta={event} distanceLabel="1.2 km" onEnter={() => setPortal('detail')} />
      )}
    </ScrollView>
  );
}

function MockNavigation(): React.JSX.Element | null {
  const hydrated = useAppSelector((state) => state.worldModes.hydrated);
  const pending = useAppSelector((state) => state.worldModes.firstRunPending);
  useEffect(() => {
    const initialize = async (): Promise<void> => {
      try {
        const key = 'many-worlds:mock:initialized';
        if (!(await AsyncStorage.getItem(key))) {
          await markWorldSelectionPending(userId);
          await AsyncStorage.setItem(key, '1');
        }
      } finally {
        await mockStore.dispatch(hydrateWorldMode(userId));
      }
    };
    void initialize().catch(() => undefined);
  }, []);
  if (!hydrated) return null;

  return (
    <NavigationContainer ref={navigationRef} onReady={() => { void BootSplash.hide({ fade: true }); }}>
      <Stack.Navigator initialRouteName={pending ? 'FirstRun' : 'Main'} screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Main" component={MockMap} />
        <Stack.Screen name="FirstRun" component={WorldSelectionScreen} />
        <Stack.Screen name="WorldModes" component={WorldModesScreen} />
        <Stack.Screen name="WorldFusion" component={WorldFusionScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

export function WorldsMockApp(): React.JSX.Element {
  return (
    <GestureHandlerRootView style={styles.root}>
      <Provider store={mockStore}>
        <SafeAreaProvider>
          <ThemeProvider>
            <MockNavigation />
          </ThemeProvider>
        </SafeAreaProvider>
      </Provider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: 20, gap: 12 },
  title: { fontSize: 24, fontWeight: '700' },
  map: { minHeight: 140, backgroundColor: '#dcebe1', justifyContent: 'center', alignItems: 'center', gap: 12 },
  mapLabel: { color: '#143c2e', fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
