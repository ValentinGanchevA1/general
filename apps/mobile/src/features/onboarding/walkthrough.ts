import AsyncStorage from '@react-native-async-storage/async-storage';
import { isWorldModeId, type WorldModeId } from '@/features/worldModes/worldModes';

// Explicit QA opt-in: the store/production flow is unchanged.
export const MANY_WORLDS_WALKTHROUGH_ENABLED = process.env.NEXUS_WORLDS_QA === '1';

export const WALKTHROUGH_STEPS = ['profile', 'interests', 'goals', 'labels', 'world', 'summary'] as const;
export type WalkthroughStep = typeof WALKTHROUGH_STEPS[number];

export const LABEL_OPTIONS = [
  'explorer', 'social', 'creative', 'ambitious', 'calm', 'strategic',
  'curious', 'independent', 'supportive', 'organizer', 'dreamer',
] as const;
export type IdentityLabel = typeof LABEL_OPTIONS[number];

export function labelTitle(label: IdentityLabel): string {
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function normalizeLabels(value: unknown): IdentityLabel[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is IdentityLabel =>
    typeof item === 'string' && (LABEL_OPTIONS as readonly string[]).includes(item)))];
}

export type WalkthroughDraft = {
  displayName: string;
  interests: readonly string[];
  goals: readonly string[];
  labels: readonly IdentityLabel[];
  world: WorldModeId | null;
  birthDateValid: boolean;
};

export function canAdvanceWalkthroughStep(step: WalkthroughStep, draft: WalkthroughDraft): boolean {
  switch (step) {
    case 'profile': return draft.displayName.trim().length >= 2 && draft.birthDateValid;
    case 'interests': return draft.interests.length >= 3;
    case 'goals': return draft.goals.length > 0;
    // Visiting the page is mandatory; disclosing a personality label is not.
    case 'labels': return true;
    case 'world': return isWorldModeId(draft.world);
    case 'summary': return WALKTHROUGH_STEPS.slice(0, -1).every(
      (previous) => canAdvanceWalkthroughStep(previous, draft),
    );
  }
}

function labelKey(userId: string): string {
  if (!userId.trim()) throw new Error('A signed-in account is required');
  return 'g88:qa-identity-labels:v1:' + encodeURIComponent(userId);
}

/** Private, account-scoped device preference. Never sent to profile API or ranking. */
export async function readIdentityLabels(userId: string): Promise<IdentityLabel[]> {
  const value = await AsyncStorage.getItem(labelKey(userId));
  if (value == null) return [];
  try { return normalizeLabels(JSON.parse(value)); } catch { return []; }
}

export async function writeIdentityLabels(userId: string, labels: readonly IdentityLabel[]): Promise<void> {
  await AsyncStorage.setItem(labelKey(userId), JSON.stringify(normalizeLabels(labels)));
}
