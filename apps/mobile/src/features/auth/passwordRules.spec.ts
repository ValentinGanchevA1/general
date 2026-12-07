import { confirmPasswordError, passwordRuleError, passwordRuleState } from './passwordRules';

describe('passwordRuleState', () => {
  it('requires length, a digit, and an uppercase letter', () => {
    expect(passwordRuleState('short')).toEqual({ minLength: false, number: false, uppercase: false });
    expect(passwordRuleState('longenough')).toEqual({ minLength: true, number: false, uppercase: false });
    expect(passwordRuleState('longenough1')).toEqual({ minLength: true, number: true, uppercase: false });
    expect(passwordRuleState('Longenough1')).toEqual({ minLength: true, number: true, uppercase: true });
  });
});

describe('passwordRuleError', () => {
  it('blocks empty and incomplete passwords', () => {
    expect(passwordRuleError('')).toBe('Password is required');
    expect(passwordRuleError('password1')).toBe(
      'Password needs 8 characters, a number, and an uppercase letter.',
    );
    expect(passwordRuleError('Password1')).toBeNull();
  });
});

describe('confirmPasswordError', () => {
  it('requires a match', () => {
    expect(confirmPasswordError('Password1', '')).toBe('Confirm your password');
    expect(confirmPasswordError('Password1', 'Password2')).toBe('Passwords do not match.');
    expect(confirmPasswordError('Password1', 'Password1')).toBeNull();
  });
});
