/** Registration and recovery share the existing API policy. Composition is optional guidance. */
export const MIN_PASSWORD_LEN = 8;
export const MAX_PASSWORD_BYTES = 72;

export interface PasswordRuleState {
  minLength: boolean;
  maxBytes: boolean;
  number: boolean;
  uppercase: boolean;
}

function utf8CodePointBytes(point: number): number {
  if (point <= 0x7f) return 1;
  if (point <= 0x7ff) return 2;
  if (point <= 0xffff) return 3;
  return 4;
}

export function passwordRuleState(password: string): PasswordRuleState {
  let characters = 0;
  let bytes = 0;
  for (const char of password) {
    characters += 1;
    bytes += utf8CodePointBytes(char.codePointAt(0) ?? 0);
  }
  return {
    minLength: characters >= MIN_PASSWORD_LEN,
    maxBytes: bytes <= MAX_PASSWORD_BYTES,
    number: /[0-9]/.test(password),
    uppercase: /[A-Z]/.test(password),
  };
}

export function passwordRuleError(password: string): string | null {
  if (!password) return 'Password is required';
  const rules = passwordRuleState(password);
  if (!rules.minLength || !rules.maxBytes) {
    return 'Use at least 8 characters and no more than 72 UTF-8 bytes.';
  }
  return null;
}

export function confirmPasswordError(password: string, confirm: string): string | null {
  if (!confirm) return 'Confirm your password';
  if (password !== confirm) return 'Passwords do not match.';
  return null;
}
