// In-memory access token store. Long-lived refresh tokens reside exclusively
// in HttpOnly, SameSite=Lax cookies managed by the backend under /api/auth.

let inMemoryAccessToken = null;
let inMemoryCsrfToken = null;

function clearLegacyLocalStorageAuth() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem('access_token');
      window.localStorage.removeItem('refresh_token');
      window.localStorage.removeItem('user');
    }
  } catch {
    // Ignore storage access errors
  }
}

clearLegacyLocalStorageAuth();

export function getAccessToken() {
  return inMemoryAccessToken;
}

export function setAccessToken(token) {
  inMemoryAccessToken = typeof token === 'string' && token ? token : null;
}

export function setCsrfToken(token) {
  inMemoryCsrfToken = typeof token === 'string' && token ? token : null;
}

export function readCookieValue(cookieHeader, name) {
  if (typeof cookieHeader !== 'string' || !cookieHeader || !name) {
    return null;
  }
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key === name) {
      const raw = trimmed.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

export function getCsrfToken() {
  if (typeof document !== 'undefined' && typeof document.cookie === 'string') {
    const fromCookie = readCookieValue(document.cookie, 'ca_csrf_token');
    if (fromCookie) {
      return fromCookie;
    }
  }
  return inMemoryCsrfToken;
}

export function clearAuthMemory() {
  inMemoryAccessToken = null;
  inMemoryCsrfToken = null;
  clearLegacyLocalStorageAuth();
}
