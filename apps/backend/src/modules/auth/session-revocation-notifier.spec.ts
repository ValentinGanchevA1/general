import { SessionRevocationNotifier } from './session-revocation-notifier';

describe('SessionRevocationNotifier', () => {
  it('isolates a failed post-commit listener and removes subscriptions on teardown', () => {
    const notifier = new SessionRevocationNotifier();
    const failing = jest.fn(() => { throw new Error('transport unavailable'); });
    const surviving = jest.fn();
    const remove = notifier.subscribe(failing);
    const removeSurviving = notifier.subscribe(surviving);
    expect(() => notifier.notify('subject')).not.toThrow();
    expect(surviving).toHaveBeenCalledWith('subject');
    remove();
    removeSurviving();
    notifier.notify('another-subject');
    expect(failing).toHaveBeenCalledTimes(1);
    expect(surviving).toHaveBeenCalledTimes(1);
  });
});
