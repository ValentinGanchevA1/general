export const TOTAL_STEPS = 5;

export function getOnboardingContinueLabel(step: number, interestCount: number): string {
  if (step === TOTAL_STEPS) return 'Enter NEXUS';
  if (step === 2 && interestCount === 0) return 'Skip for now';
  return 'Continue';
}
