export const MAX_INTERESTS = 6;

export interface InterestToggleResult {
  next: string[];
  atCap: boolean;
}

/** Toggle a profile interest. Adding past the cap is ignored. Empty selection is allowed. */
export function toggleInterest(selected: readonly string[], value: string): InterestToggleResult {
  if (selected.includes(value)) {
    return { next: selected.filter((item) => item !== value), atCap: false };
  }
  if (selected.length >= MAX_INTERESTS) {
    return { next: [...selected], atCap: true };
  }
  return { next: [...selected, value], atCap: false };
}
