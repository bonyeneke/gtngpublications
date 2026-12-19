let csrf = '';
export interface User { id: string; name: string; role: 'ADMIN' | 'EDITOR' | 'APPROVER' | 'DISTRIBUTOR' | 'AUDITOR' }
export interface Session { user: User | null; csrf: string; mode: 'simulate' | 'live' }

export async function api<T = void>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== 'GET') headers['X-CSRF-Token'] = csrf;
  const form = body instanceof FormData;
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api' + path, {
    method, headers, body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const json = await response.json().catch(() => ({}));
    throw new Error(json.error ?? 'Request failed (' + response.status + ')');
  }
  return response.status === 204 ? undefined as T : await response.json() as T;
}
export async function getSession() {
  const session = await api<Session>('/auth/session');
  csrf = session.csrf;
  return session;
}
