import { boundSocketSessionEpoch, currentSocketSessionIndexes, parseSocketSessionEpoch } from './socket-session-epoch';

const subject = '11111111-1111-4111-8111-111111111111';
const expiresAt = Math.floor(Date.now() / 1000) + 3600;
const session = { subject, version: 3, expiresAt };

describe('socket session credential epochs', () => {
  it('requires an expiration claim and rejects expired tokens', () => {
    expect(() => parseSocketSessionEpoch({ sub: subject, auth_version: 3 })).toThrow();
    expect(() => parseSocketSessionEpoch({ sub: subject, exp: 1 })).toThrow();
    expect(parseSocketSessionEpoch({ sub: subject, exp: expiresAt })).toEqual({ subject, version: 0, expiresAt });
  });

  it('binds only canonical server metadata to the same admitted subject', () => {
    expect(boundSocketSessionEpoch({ userId: subject, sessionEpoch: session }, () => true)).toEqual(session);
    expect(boundSocketSessionEpoch({ userId: subject, sessionEpoch: { ...session, subject: '22222222-2222-4222-8222-222222222222' } }, () => true)).toBeUndefined();
    expect(boundSocketSessionEpoch({ userId: subject, credentialVersion: 3, credentialExpiresAt: expiresAt }, () => true)).toBeUndefined();
    expect(boundSocketSessionEpoch({ userId: subject, sessionEpoch: session }, () => false)).toBeUndefined();
  });

  it('distinguishes sockets for the same account and denies missing metadata', async () => {
    const query = jest.fn().mockResolvedValue([{ id: subject, auth_version: 3 }]);
    const allowed = await currentSocketSessionIndexes({ query }, [
      session, { ...session, version: 2 }, undefined, { subject, expiresAt },
      { ...session, expiresAt: 1 },
    ]);
    expect([...allowed]).toEqual([0]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('deleted_at IS NULL'), [[subject]]);
  });

  it('denies deleted or missing users', async () => {
    const query = jest.fn().mockResolvedValue([]);
    expect([...(await currentSocketSessionIndexes({ query }, [session]))]).toEqual([]);
  });

  it('bounds query batches and does not return earlier approvals on later failure', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ id: subject, auth_version: 3 }])
      .mockRejectedValueOnce(new Error('private driver details'));
    await expect(currentSocketSessionIndexes({ query }, Array.from({ length: 257 }, () => session)))
      .rejects.toMatchObject({ status: 503, response: { code: 'auth.session_check_unavailable' } });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('does not query the database for malformed candidates', async () => {
    const query = jest.fn();
    expect([...(await currentSocketSessionIndexes({ query }, [null, {}, { ...session, version: -1 }]))]).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
});
