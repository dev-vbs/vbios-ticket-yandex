const COOKIE_NAME = 'session_id';
const COOKIE_DAYS = 3;

export function setCookie(value: string): void {
  const expires = new Date();
  expires.setTime(expires.getTime() + COOKIE_DAYS * 24 * 60 * 60 * 1000);
  document.cookie = `${COOKIE_NAME}=${value};expires=${expires.toUTCString()};path=/;SameSite=Lax`;
}

export function getCookie(): string | null {
  const name = COOKIE_NAME + '=';
  const decodedCookie = decodeURIComponent(document.cookie);
  const ca = decodedCookie.split(';');
  for (let i = 0; i < ca.length; i++) {
    let c = ca[i].trim();
    if (c.indexOf(name) === 0) {
      return c.substring(name.length, c.length);
    }
  }
  return null;
}

export function removeCookie(): void {
  document.cookie = `${COOKIE_NAME}=;expires=Thu, 01 Jan 1970 00:00:00 UTC;path=/;SameSite=Lax`;
}

export function extendCookie(): void {
  const value = getCookie();
  if (value) {
    setCookie(value);
  }
}

const PARTNER_COOKIE_NAME = 'partner_id';
const PARTNER_COOKIE_DAYS = 30;

export function encodePartnerIdBase64url(id: number): string {
  return btoa(String(id)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodePartnerIdBase64url(value: string): string {
  // Обратная совместимость: если уже пришло просто число — используем как есть
  if (/^\d+$/.test(value)) {
    return value;
  }
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/');
    const padding = (4 - (padded.length % 4)) % 4;
    return atob(padded + '='.repeat(padding));
  } catch {
    return value;
  }
}

export function setPartnerCookie(value: string): void {
  const expires = new Date();
  expires.setTime(expires.getTime() + PARTNER_COOKIE_DAYS * 24 * 60 * 60 * 1000);
  document.cookie = `${PARTNER_COOKIE_NAME}=${value};expires=${expires.toUTCString()};path=/;SameSite=Lax`;
}

export function getPartnerCookie(): string | null {
  const name = PARTNER_COOKIE_NAME + '=';
  const decodedCookie = decodeURIComponent(document.cookie);
  const ca = decodedCookie.split(';');
  for (let i = 0; i < ca.length; i++) {
    let c = ca[i].trim();
    if (c.indexOf(name) === 0) {
      return c.substring(name.length, c.length);
    }
  }
  return null;
}

export function removePartnerCookie(): void {
  document.cookie = `${PARTNER_COOKIE_NAME}=;expires=Thu, 01 Jan 1970 00:00:00 UTC;path=/;SameSite=Lax`;
}

export function parseAndSavePartnerId(): void {
  const urlParams = new URLSearchParams(window.location.search);
  const partnerId = urlParams.get('partner_id');
  if (partnerId) {
    const decoded = decodePartnerIdBase64url(partnerId);
    setPartnerCookie(decoded);
    urlParams.delete('partner_id');
    const newSearch = urlParams.toString();
    const newUrl = window.location.pathname + (newSearch ? '?' + newSearch : '') + window.location.hash;
    window.history.replaceState({}, '', newUrl);
  }
}

export function parseAndSaveSessionId(): void {
  const urlParams = new URLSearchParams(window.location.search);
  const sessionId = urlParams.get('session_id');
  if (sessionId) {
    setCookie(sessionId);
    urlParams.delete('session_id');
    const newSearch = urlParams.toString();
    const newUrl = window.location.pathname + (newSearch ? '?' + newSearch : '') + window.location.hash;
    window.history.replaceState({}, '', newUrl);
  }
}

const RESET_LINK_KEY = 'password_reset_link';

export function clearResetLink(): void {
  sessionStorage.removeItem(RESET_LINK_KEY);
}

export function readResetLink(): { login: string; token: string } | null {
  const url = new URL(window.location.href);
  if (url.searchParams.has('token')) {
    const login = url.searchParams.get('login');
    const token = url.searchParams.get('token');
    url.searchParams.delete('login');
    url.searchParams.delete('token');
    window.history.replaceState(window.history.state, '', url);
    clearResetLink();
    if (!login || !token) return null;
    const link = { login, token };
    sessionStorage.setItem(RESET_LINK_KEY, JSON.stringify(link));
    return link;
  }
  const saved = sessionStorage.getItem(RESET_LINK_KEY);
  return saved ? JSON.parse(saved) : null;
}
