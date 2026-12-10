import { MAX_INTERESTS, toggleInterest } from './interestSelection';

describe('toggleInterest', () => {
  it('adds and removes within the cap', () => {
    expect(toggleInterest([], 'music')).toEqual({ next: ['music'], atCap: false });
    expect(toggleInterest(['music'], 'music')).toEqual({ next: [], atCap: false });
  });

  it('ignores a seventh interest', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(six).toHaveLength(MAX_INTERESTS);
    expect(toggleInterest(six, 'g')).toEqual({ next: six, atCap: true });
  });

  it('preserves sequential selections and never exceeds the onboarding cap', () => {
    const selected = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].reduce<string[]>((current, value) => toggleInterest(current, value).next, []);
    expect(selected).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(toggleInterest(toggleInterest(selected, 'b').next, 'g').next).toEqual(['a', 'c', 'd', 'e', 'f', 'g']);
  });

  it('still allows removing one when the cap is full', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(toggleInterest(six, 'f').next).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});
