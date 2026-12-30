import { extractMessage } from './extractMessage';

describe('extractMessage', () => {
  it('maps axios 429 transport errors to user-facing rate-limit copy', () => {
    expect(extractMessage(new Error('Request failed with status code 429'), 'Failed to load')).toBe(
      'Too many requests — try again shortly',
    );
  });

  it('uses structured statusCode when the API client wraps a 429', () => {
    expect(
      extractMessage(
        {
          statusCode: 429,
          code: 'unknown',
          message: 'Request failed with status code 429',
        },
        'Failed to load',
      ),
    ).toBe('Too many requests — try again shortly');
  });

  it('does not expose generic axios 4xx transport text', () => {
    expect(extractMessage(new Error('Request failed with status code 404'), 'Failed to load')).toBe(
      'Failed to load',
    );
  });

  it('does not expose Nest missing-route API paths', () => {
    expect(
      extractMessage(
        {
          statusCode: 404,
          code: 'unknown',
          message: 'Cannot GET /api/v1/events/9812eebf-57e5-4a79-ba23-52bd014a44d9/reviews',
        },
        'Could not load event reviews. Try again.',
      ),
    ).toBe('Could not load event reviews. Try again.');
  });

  it('does not expose generic axios 5xx transport text', () => {
    expect(extractMessage(new Error('Request failed with status code 500'), 'Failed to load')).toBe(
      'Something went wrong — try again in a moment',
    );
  });

  it('reports 503 without inferring a server cold start', () => {
    expect(extractMessage(new Error('Request failed with status code 503'), 'Failed to load')).toBe(
      'Service temporarily unavailable — try again shortly',
    );
  });

  it('preserves product-authored API messages', () => {
    expect(
      extractMessage(
        {
          statusCode: 400,
          code: 'profile.underage',
          message: 'You must be 18+ to use NEXUS.',
        },
        'Failed to update profile',
      ),
    ).toBe('You must be 18+ to use NEXUS.');
  });

  it('reports an unreachable endpoint without assuming a cold start', () => {
    expect(extractMessage(new Error('Network request failed'), 'Failed to load')).toBe(
      'Unable to reach the server — check your connection and try again',
    );
  });

  it.each([502, 503, 504])('maps generic HTTP %s independently of network failures', statusCode => {
    expect(extractMessage({ statusCode, code: 'unknown', message: 'Request failed with status code ' + statusCode }, 'Login failed'))
      .toBe('Service temporarily unavailable — try again shortly');
  });

  it.each([
    { statusCode: 0, code: 'network', message: 'Network Error' },
    { statusCode: 0, code: 'network', message: 'DNS lookup failed for android-ci.invalid' },
    { statusCode: 0, code: 'network', message: 'socket hang up' },
    new Error('Failed to fetch'),
  ])('redacts network transport details: %#', error => {
    expect(extractMessage(error, 'Login failed')).toBe('Unable to reach the server — check your connection and try again');
  });

  it.each([
    { statusCode: 0, code: 'timeout', message: 'transport details withheld' },
    new Error('timeout of 15000ms exceeded'),
    new Error('ETIMEDOUT'),
  ])('distinguishes timeout from network unavailability: %#', error => {
    expect(extractMessage(error, 'Login failed')).toBe('Connection timed out — try again');
  });

  it('does not interpret digits or timeout words in authored HTTP errors as transport failures', () => {
    expect(extractMessage({ statusCode: 400, code: 'validation', message: 'Reference 503 is invalid' }, 'Login failed'))
      .toBe('Reference 503 is invalid');
    expect(extractMessage({ statusCode: 409, code: 'conflict', message: 'Change the timeout preference' }, 'Login failed'))
      .toBe('Change the timeout preference');
    expect(extractMessage({ statusCode: 503, code: 'account.unavailable', message: 'Account deletion is temporarily unavailable.' }, 'Failed'))
      .toBe('Account deletion is temporarily unavailable.');
  });
});
