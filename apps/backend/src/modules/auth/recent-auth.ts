/** Only a verified provider authentication time, never token issuance/refresh time. */
export function recentAuthenticationTime(value: unknown, now = Math.floor(Date.now() / 1000)): number | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 ||
      value > now || now - value > 300) return undefined;
  return value;
}
