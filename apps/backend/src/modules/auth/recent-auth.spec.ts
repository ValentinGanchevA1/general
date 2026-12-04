import { recentAuthenticationTime } from './recent-auth';

describe('recent authentication policy', () => {
  const now = 1800000000;
  it.each([undefined, null, '1800000000', NaN, Infinity, now + 1, now - 301, now - 0.5, 0])('rejects %s', value => {
    expect(recentAuthenticationTime(value, now)).toBeUndefined();
  });
  it.each([now, now - 300])('accepts %s', value => {
    expect(recentAuthenticationTime(value, now)).toBe(value);
  });
});
