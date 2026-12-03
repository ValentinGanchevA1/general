/** Only an explicitly configured distinct, same-target connection is accepted. */
export function validateRestrictedTarget(runtimeRaw: string, workerRaw: string, role: string): string {
  try {
    const runtime = new URL(runtimeRaw);
    const worker = new URL(workerRaw);
    const password = decodeURIComponent(worker.password);
    const user = decodeURIComponent(worker.username);
    const runtimeUser = decodeURIComponent(runtime.username);
    const pooler = worker.hostname.endsWith('.pooler.supabase.com');
    const suffix = pooler ? '.' + runtimeUser.split('.').at(-1) : '';
    if (!['postgres:', 'postgresql:'].includes(worker.protocol) ||
        worker.protocol !== runtime.protocol || worker.hostname !== runtime.hostname ||
        (worker.port || '5432') !== (runtime.port || '5432') || worker.pathname !== runtime.pathname ||
        workerRaw.includes('#') || runtimeRaw.includes('#') || !worker.hostname || worker.pathname === '/' || !worker.pathname || !password || (/\s/.test(password) || password.includes(String.fromCharCode(0))) || password === decodeURIComponent(runtime.password) ||
        user !== role + suffix || user === runtimeUser ||
        (pooler && !/^[a-z0-9]{20}$/.test(suffix.slice(1))) ||
        worker.searchParams.getAll('sslmode').length > 1 ||
        [...worker.searchParams.keys()].some(key => key !== 'sslmode')) throw new Error('Invalid restricted database target');
    return role;
  } catch { throw new Error('Invalid restricted database target'); }
}
