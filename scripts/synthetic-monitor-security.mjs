const PRODUCTION = new Set(['https://g88-api.onrender.com', 'https://api.g88.app']);
const LOCAL = new Set(['http://127.0.0.1:3000', 'http://localhost:3000']);

export function readMonitorConfig(env) {
  const raw = env.MONITOR_API_URL;
  if (typeof raw !== 'string' || raw.trim() !== raw || !raw) throw new Error('Invalid target');
  const url = new URL(raw);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      ![url.origin, url.origin + '/'].includes(raw)) throw new Error('Invalid target');
  if (!LOCAL.has(url.origin) && !PRODUCTION.has(url.origin)) throw new Error('Target not allowed');
  if (PRODUCTION.has(url.origin) && env.MONITOR_ALLOW_PRODUCTION !== 'true') {
    throw new Error('Production probe not explicitly approved');
  }
  function user(prefix, displayName) {
    const email = env[prefix + '_EMAIL'];
    const password = env[prefix + '_PASSWORD'];
    if (typeof email !== 'string' || /[\s\p{Cc}\p{Cf}]/u.test(email) ||
        typeof password !== 'string' || !password.trim()) throw new Error('Credentials missing');
    const [local, domain, extra] = email.split('@');
    if (!local || !domain || extra !== undefined || !domain.includes('.') ||
        domain.startsWith('.') || domain.endsWith('.')) throw new Error('Invalid email');
    return { email, password, displayName };
  }
  const userA = user('MONITOR_USER_A', 'Monitor A');
  const userB = user('MONITOR_USER_B', 'Monitor B');
  if (userA.email.toLowerCase() === userB.email.toLowerCase()) throw new Error('Accounts must differ');
  return { base: url.origin, userA, userB };
}

// Only fixed call-site labels and tightly bounded HTTP status diagnostics.
// Never emit response bodies, account identifiers, tokens or exception messages.
export function diagnostic(label, detail = '') {
  const safeLabel = String(label).replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 160);
  const match = /^HTTP ([1-5]\d{2})(?:\s|$)/.exec(String(detail));
  return match ? safeLabel + ' HTTP ' + match[1] : safeLabel;
}

export function createMonitorTransport(base, fetchImpl, ioImpl) {
  const sockets = new Set();
  async function request(method, path, body, token) {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
      throw new Error('Invalid API path');
    }
    const url = new URL(base + '/api/v1' + path);
    if (url.origin !== base || !url.pathname.startsWith('/api/v1/')) throw new Error('Invalid API path');
    const res = await fetchImpl(url.href, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  function connectSocket(token) {
    return new Promise((resolve, reject) => {
      const socket = ioImpl(base + '/realtime', {
        auth: { token }, transports: ['websocket'], reconnection: false, timeout: 10000,
      });
      sockets.add(socket);
      const onError = () => {
        clearTimeout(timer);
        socket.off('connect', onConnect);
        socket.disconnect();
        sockets.delete(socket);
        reject(new Error('Socket connection failed'));
      };
      const onConnect = () => {
        clearTimeout(timer);
        socket.off('connect_error', onError);
        resolve(socket);
      };
      const timer = setTimeout(onError, 10000);
      socket.once('connect', onConnect);
      socket.once('connect_error', onError);
    });
  }
  return {
    post: (path, body, token) => request('POST', path, body, token),
    get: (path, token) => request('GET', path, undefined, token),
    patch: (path, body, token) => request('PATCH', path, body, token),
    connectSocket,
    closeSockets: () => {
      for (const socket of sockets) {
        socket.disconnect();
      }
      sockets.clear();
    },
  };
}
