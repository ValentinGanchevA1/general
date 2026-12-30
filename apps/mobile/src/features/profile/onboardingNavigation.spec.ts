import { getOnboardingContinueLabel, TOTAL_STEPS } from './onboardingNavigation';

describe('getOnboardingContinueLabel', () => {
  it('allows optional empty interests and continues when interests are selected', () => {
    expect(getOnboardingContinueLabel(2, 0)).toBe('Skip for now');
    expect(getOnboardingContinueLabel(2, 1)).toBe('Continue');
    expect(getOnboardingContinueLabel(2, 6)).toBe('Continue');
  });

  it('keeps the normal and final step labels independent of interests', () => {
    for (const step of [1, 3, 4]) {
      expect(getOnboardingContinueLabel(step, 0)).toBe('Continue');
      expect(getOnboardingContinueLabel(step, 6)).toBe('Continue');
    }
    expect(getOnboardingContinueLabel(TOTAL_STEPS, 0)).toBe('Enter NEXUS');
    expect(getOnboardingContinueLabel(TOTAL_STEPS, 6)).toBe('Enter NEXUS');
  });
});
