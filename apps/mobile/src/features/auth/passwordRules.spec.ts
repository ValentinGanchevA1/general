import { confirmPasswordError, passwordRuleError, passwordRuleState } from './passwordRules';

describe('passwordRuleState', () => {
  it('distinguishes required length and byte limits from optional composition guidance', () => {
    expect(passwordRuleState('short')).toEqual({ minLength: false, maxBytes: true, number: false, uppercase: false });
    expect(passwordRuleState('Longenough1')).toEqual({ minLength: true, maxBytes: true, number: true, uppercase: true });
    expect(passwordRuleState('😀'.repeat(4)).minLength).toBe(false);
  });

  it('keeps number guidance limited to ASCII digits', () => {
    expect(passwordRuleState('password0').number).toBe(true);
    expect(passwordRuleState('password9').number).toBe(true);
    expect(passwordRuleState('password١').number).toBe(false);
    expect(passwordRuleState('password９').number).toBe(false);
    expect(passwordRuleError('password١')).toBeNull();
  });

  it('handles the bcrypt UTF-8 byte boundary', () => {
    expect(passwordRuleState('😀'.repeat(18)).maxBytes).toBe(true);
    expect(passwordRuleState('😀'.repeat(19)).maxBytes).toBe(false);
    expect(passwordRuleState('я'.repeat(36)).maxBytes).toBe(true);
    expect(passwordRuleState('я'.repeat(37)).maxBytes).toBe(false);
  });
});

describe('passwordRuleError', () => {
  it('accepts existing-policy passwords without mandatory composition rules', () => {
    expect(passwordRuleError('password')).toBeNull();
    expect(passwordRuleError('😀'.repeat(8))).toBeNull();
    expect(passwordRuleError('a'.repeat(72))).toBeNull();
  });

  it('rejects empty, short and overlong passwords', () => {
    expect(passwordRuleError('')).toBe('Password is required');
    for (const password of ['1234567', '😀'.repeat(4), 'a'.repeat(73), '😀'.repeat(19)]) {
      expect(passwordRuleError(password)).not.toBeNull();
    }
  });
});

describe('confirmPasswordError', () => {
  it('requires a match', () => {
    expect(confirmPasswordError('Password1', '')).toBe('Confirm your password');
    expect(confirmPasswordError('Password1', 'Password2')).toBe('Passwords do not match.');
    expect(confirmPasswordError('Password1', 'Password1')).toBeNull();
  });
});
