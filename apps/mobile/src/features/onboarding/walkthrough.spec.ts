import AsyncStorage from '@react-native-async-storage/async-storage';
import { WALKTHROUGH_STEPS, canAdvanceWalkthroughStep, normalizeLabels, readIdentityLabels, writeIdentityLabels, type WalkthroughDraft } from './walkthrough';

const draft: WalkthroughDraft = {
  displayName: 'Nexus Tester', interests: ['travel', 'music', 'ai'], goals: ['events'],
  labels: [], world: 'sanctuary', birthDateValid: true,
};

it('visits the full mandatory sequence in order', () => {
  expect(WALKTHROUGH_STEPS).toEqual(['profile', 'interests', 'goals', 'labels', 'world', 'summary']);
  expect(WALKTHROUGH_STEPS.every((step) => canAdvanceWalkthroughStep(step, draft))).toBe(true);
});

it.each([
  { displayName: ' ' }, { birthDateValid: false }, { interests: ['ai'] }, { goals: [] }, { world: null },
])('blocks final completion for incomplete inputs: %p', (patch) => {
  expect(canAdvanceWalkthroughStep('summary', { ...draft, ...patch })).toBe(false);
});

it('does not require private self-description to enter', () => {
  expect(canAdvanceWalkthroughStep('labels', draft)).toBe(true);
  expect(normalizeLabels(['curious', 'curious', 'unknown', '__proto__'])).toEqual(['curious']);
});

it('scopes labels to the owning account and supports clearing them', async () => {
  const storage = AsyncStorage as jest.Mocked<typeof AsyncStorage>;
  storage.getItem.mockResolvedValueOnce('["curious","unknown"]');
  expect(await readIdentityLabels('user-a')).toEqual(['curious']);
  await writeIdentityLabels('user-b', []);
  expect(storage.getItem).toHaveBeenCalledWith('g88:qa-identity-labels:v1:user-a');
  expect(storage.setItem).toHaveBeenCalledWith('g88:qa-identity-labels:v1:user-b', '[]');
});
