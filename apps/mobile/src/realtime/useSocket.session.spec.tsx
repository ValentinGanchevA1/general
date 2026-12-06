import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { disconnectSocket, socketSendMessage, useSocket } from './useSocket';

let mockGeneration = 1;
let mockCommittedGeneration: number | null = 1;
const mockGetAccessToken = jest.fn();
const mockListeners = new Set<() => void>();
const mockIo = jest.fn();
const mockRefreshSocketSession = jest.fn();
jest.mock('@/api/client', () => ({ refreshSocketSession: (generation: number) => mockRefreshSocketSession(generation) }));

jest.mock('@/api/tokenStore', () => ({
  tokenStore: {
    getSessionGeneration: () => mockGeneration,
    getAccessToken: () => mockGetAccessToken(),
    subscribeSessionGeneration: (listener: () => void) => {
      mockListeners.add(listener);
      return () => { mockListeners.delete(listener); };
    },
  },
}));
jest.mock('@/hooks/redux', () => ({
  useAppSelector: (selector: (state: { auth: { sessionGeneration: number | null } }) => unknown) =>
    selector({ auth: { sessionGeneration: mockCommittedGeneration } }),
}));
jest.mock('@/config', () => ({ Config: { API_BASE_URL: 'https://example.invalid' } }));
jest.mock('socket.io-client', () => ({ io: (...args: unknown[]) => mockIo(...args) }));

function replaceSession(): void {
  mockGeneration += 1;
  for (const listener of [...mockListeners]) listener();
}

describe('socket transport session generation', () => {
  const initialAppState = AppState.currentState;
  beforeEach(() => {
    disconnectSocket();
    AppState.currentState = 'active';
    mockGeneration = 1;
    mockCommittedGeneration = 1;
    mockListeners.clear();
    mockIo.mockReset();
    mockRefreshSocketSession.mockReset().mockResolvedValue('refreshed');
    mockGetAccessToken.mockReset().mockResolvedValue('token-a');
  });

  afterEach(() => {
    disconnectSocket();
    AppState.currentState = initialAppState;
  });

  it('recovers once from namespace denial and ignores late refresh after account replacement', async () => {
    const socket = {
      connected: false,
      on: jest.fn(), off: jest.fn(), connect: jest.fn(), emit: jest.fn(),
      disconnect: jest.fn(), removeAllListeners: jest.fn(),
    };
    mockIo.mockReturnValue(socket);
    let resolveRefresh!: (outcome: string) => void;
    mockRefreshSocketSession.mockImplementationOnce(() => new Promise<string>(resolve => { resolveRefresh = resolve; }));
    const { unmount } = renderHook(() => useSocket());
    try {
      await waitFor(() => expect(mockIo).toHaveBeenCalledTimes(1));
      const listener: unknown = socket.on.mock.calls.find(call => call[0] === 'connect_error')?.[1];
      if (typeof listener !== 'function') throw new Error('Missing connect_error handler');
      socket.connect.mockClear();
      act(() => {
        listener(new Error('Unauthorized'));
        listener(new Error('Unauthorized'));
      });
      expect(mockRefreshSocketSession).toHaveBeenCalledTimes(1);
      expect(mockRefreshSocketSession).toHaveBeenCalledWith(1);
      await act(async () => { replaceSession(); resolveRefresh('refreshed'); });
      expect(socket.connect).not.toHaveBeenCalled();
    } finally { unmount(); }
  });

  it('does not open a transport from a token read superseded by session replacement', async () => {
    let finish!: (token: string) => void;
    mockGetAccessToken.mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve; }));
    const { unmount } = renderHook(() => useSocket());
    try {
      await waitFor(() => expect(mockGetAccessToken).toHaveBeenCalledTimes(1));
      await act(async () => { replaceSession(); finish('token-a'); });
      expect(mockIo).not.toHaveBeenCalled();
    } finally { unmount(); }
  });

  it('opens a replacement transport only after the new session is committed without remounting', async () => {
    const makeSocket = () => ({
      connected: true,
      on: jest.fn(), off: jest.fn(), connect: jest.fn(), emit: jest.fn(),
      disconnect: jest.fn(), removeAllListeners: jest.fn(),
    });
    const first = makeSocket();
    const second = makeSocket();
    mockIo.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const { result, rerender, unmount } = renderHook(() => useSocket());
    try {
      await waitFor(() => expect(result.current.socket).toBe(first));
      act(() => replaceSession());
      rerender(undefined);
      expect(first.disconnect).toHaveBeenCalledTimes(1);
      expect(result.current.socket).toBeNull();
      expect(mockIo).toHaveBeenCalledTimes(1);
      mockCommittedGeneration = mockGeneration;
      mockGetAccessToken.mockResolvedValue('token-b');
      rerender(undefined);
      await waitFor(() => expect(result.current.socket).toBe(second));
      expect(mockIo).toHaveBeenCalledTimes(2);
    } finally { unmount(); }
  });

  it('disconnects the prior transport and rejects its pending handshake and chat acknowledgement', async () => {
    const socket = {
      connected: true,
      on: jest.fn(), off: jest.fn(), connect: jest.fn(), emit: jest.fn(),
      disconnect: jest.fn(), removeAllListeners: jest.fn(),
    };
    mockIo.mockReturnValue(socket);
    const { unmount } = renderHook(() => useSocket());
    try {
      await waitFor(() => expect(mockIo).toHaveBeenCalledTimes(1));
      const options = mockIo.mock.calls[0]?.[1] as {
        auth: (callback: (auth: { token: string | null }) => void) => Promise<void>;
      } | undefined;
      if (options == null || typeof options.auth !== 'function') {
        throw new Error('Expected socket authentication callback');
      }
      let finish!: (token: string) => void;
      mockGetAccessToken.mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve; }));
      const handshake = jest.fn();
      const pendingHandshake = options.auth(handshake);
      const pendingMessage = socketSendMessage('conversation-a', 'synthetic', 'client-a');
      const acknowledge: unknown = socket.emit.mock.calls[0]?.[2];
      if (typeof acknowledge !== 'function') {
        throw new Error('Expected pending chat acknowledgement callback');
      }
      act(() => replaceSession());
      expect(socket.disconnect).toHaveBeenCalledTimes(1);
      expect(socket.removeAllListeners).toHaveBeenCalledTimes(1);
      finish('token-b');
      await pendingHandshake;
      expect(handshake).toHaveBeenCalledWith({ token: null });
      acknowledge({ ok: true, data: { id: 'old-message' } });
      await expect(pendingMessage).resolves.toBeNull();
      await expect(socketSendMessage('conversation-a', 'synthetic', 'client-b')).resolves.toBeNull();
      expect(socket.emit).toHaveBeenCalledTimes(1);
    } finally { unmount(); }
  });
});
