/** Client gate for new passwords. Login and existing reset stay length-only on the server. */
export const MIN_PASSWORD_LEN = 8;

export interface PasswordRuleState {
  minLength: boolean;
  number: boolean;
  uppercase: boolean;
}

export function passwordRuleState(password: string): PasswordRuleState {
  return {
    minLength: password.length >= MIN_PASSWORD_LEN,
    number: /[0-9]/.test(password),
    uppercase: /[A-Z]/.test(password),
  };
}

export function passwordRuleError(password: string): string | null {
  if (!password) return 'Password is required';
  const rules = passwordRuleState(password);
  if (!rules.minLength || !rules.number || !rules.uppercase) {
    return 'Password needs 8 characters, a number, and an uppercase letter.';
  }
  return null;
}

export function confirmPasswordError(password: string, confirm: string): string | null {
  if (!confirm) return 'Confirm your password';
  if (password !== confirm) return 'Passwords do not match.';
  return null;
}
