import { PURPOSE_OPTIONS } from '../profile/goalOptions';
import { INTEREST_OPTIONS } from '../profile/interestOptions';
import { WORLD_MODE_IDS, type WorldModeId } from './worldModes';

type Fit = { activity: string; goals: string[]; interests: string[] };

export const WORLD_FITS: Record<WorldModeId, Fit> = {
  nexus: { activity: 'Meet locals', goals: ['meet'], interests: ['pets'] },
  noir: { activity: 'Focus solo', goals: [], interests: ['cinema', 'series'] },
  profiler: { activity: 'Find shared interests', goals: [], interests: ['technology', 'ai', 'cybersecurity'] },
  pathfinder: { activity: 'Explore trails', goals: ['explore'], interests: ['travel', 'photography'] },
  nocturne: { activity: 'Go to gigs', goals: ['events'], interests: ['music'] },
  diplomat: { activity: 'Start conversations', goals: ['networking', 'chat'], interests: [] },
  architect: { activity: 'Plan projects', goals: [], interests: ['art', 'design'] },
  bazaar: { activity: 'Visit markets', goals: [], interests: ['cooking'] },
  vanguard: {
    activity: 'Join challenges', goals: ['activities'],
    interests: ['football', 'basketball', 'tennis', 'fitness', 'running', 'gaming'],
  },
  sanctuary: { activity: 'Unwind', goals: [], interests: ['nature', 'reading'] },
};

type Suggestion = { id: WorldModeId; reasons: string[]; score: number };

// One vote per source. A deliberate activity choice outweighs background profile matches.
export function suggestWorld(
  activities: readonly WorldModeId[],
  interests: readonly string[] = [],
  goals: readonly string[] = [],
): Suggestion | null {
  let best: Suggestion | null = null;
  for (const id of WORLD_MODE_IDS) {
    const fit = WORLD_FITS[id];
    const activity = activities.includes(id);
    const goal = PURPOSE_OPTIONS.find(({ value }) => fit.goals.includes(value) && goals.includes(value));
    const interest = INTEREST_OPTIONS.find(({ value }) => fit.interests.includes(value) && interests.includes(value));
    const score = Number(activity) * 4 + Number(Boolean(goal)) * 2 + Number(Boolean(interest));
    if (score <= (best?.score ?? 0)) continue;
    const reasons: string[] = [];
    if (activity) reasons.push(fit.activity);
    if (goal) reasons.push(goal.label);
    if (interest) reasons.push(interest.label);
    best = { id, reasons, score };
  }
  return best;
}
