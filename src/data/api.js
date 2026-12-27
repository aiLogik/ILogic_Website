// The website is static; VITE_API_URL points a production build at the separate API server.
const SESSION_KEY = 'ilogik-assistant-session';
export const API_BASE = (import.meta.env?.VITE_API_URL || '').trim().replace(/\/+$/, '');
export const apiAvailable = !!API_BASE || !!import.meta.env?.DEV;
let memoryToken = '';

const readToken = () => { try { return window.localStorage.getItem(SESSION_KEY) || memoryToken; } catch { return memoryToken; } };
export function saveSessionToken(token) {
  memoryToken = token;
  try { if (token) window.localStorage.setItem(SESSION_KEY, token); else window.localStorage.removeItem(SESSION_KEY); } catch { /* This visit still works from memory. */ }
}

// A different origin receives an explicit session token; the same origin keeps its HttpOnly cookie.
export function apiRequest(path, init = {}, fetchImpl = fetch, base = API_BASE) {
  if (!base) return fetchImpl(path, { credentials: 'same-origin', ...init });
  const token = readToken();
  return fetchImpl(base + path, { ...init, credentials: 'omit', headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
}
