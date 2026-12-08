import { cookies } from 'next/headers';
import { clearChaoticaPasswordGateCookie } from './chaoticaPasswordGate';

export const CHAOTICA_ACCESS_COOKIE = 'chaotica-supabase-session-access';
export const CHAOTICA_REFRESH_COOKIE = 'chaotica-supabase-session-refresh';
export const LEGACY_CHAOTICA_ACCESS_COOKIE = 'chaotica-supabase-access';
export const LEGACY_CHAOTICA_REFRESH_COOKIE = 'chaotica-supabase-refresh';
export const TRUSTED_DEVICE_TTL_SECONDS = 60 * 60 * 24 * 365;

const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
};

function cleanText(value) {
  return String(value || '').trim();
}

function normalizeEmail(value) {
  return cleanText(value).toLowerCase();
}

export function getSupabaseAuthConfig() {
  const supabaseUrl = cleanText(process.env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/+$/, '');
  const anonKey = cleanText(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const ownerEmail = normalizeEmail(process.env.CHAOTICA_OWNER_EMAIL);
  return { supabaseUrl, anonKey, ownerEmail, configured: Boolean(supabaseUrl && anonKey && ownerEmail) };
}

async function parseJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function getSupabaseFailure(payload, fallback) {
  return {
    error: payload?.error || fallback,
    error_code: payload?.error_code || payload?.code || null,
    error_description: payload?.error_description || payload?.msg || payload?.message || null,
    message: payload?.message || payload?.msg || null,
  };
}

function ownerEmailMatches(email, ownerEmail) {
  return normalizeEmail(email) === ownerEmail;
}

export async function clearChaoticaAuthCookies() {
  await clearChaoticaSupabaseCookies();
  await clearChaoticaPasswordGateCookie();
}

export async function clearChaoticaSupabaseCookies() {
  const cookieStore = await cookies();
  [
    CHAOTICA_ACCESS_COOKIE,
    CHAOTICA_REFRESH_COOKIE,
    LEGACY_CHAOTICA_ACCESS_COOKIE,
    LEGACY_CHAOTICA_REFRESH_COOKIE,
  ].forEach((name) => cookieStore.delete(name));
}

export async function verifySupabaseAccessToken(accessToken) {
  const config = getSupabaseAuthConfig();
  if (!config.configured) return { ok: false, configured: false, status: 503, error: 'supabase_auth_not_configured' };
  if (!accessToken) return { ok: false, configured: true, status: 401, error: 'missing_supabase_session_access_token' };
  if (accessToken === config.anonKey) {
    return { ok: false, configured: true, status: 401, error: 'anon_key_is_not_user_session_token' };
  }

  const response = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${accessToken}`,
    },
    cache: 'no-store',
  });
  const payload = response.ok ? await parseJson(response) : await parseJson(response);
  const email = normalizeEmail(payload?.email);
  const ownerMatches = response.ok && ownerEmailMatches(email, config.ownerEmail);

  return {
    ok: Boolean(response.ok && ownerMatches),
    configured: true,
    status: response.ok && !ownerMatches ? 403 : response.status,
    error: response.ok ? (ownerMatches ? null : 'owner_authorization_only') : 'invalid_supabase_session_access_token',
    error_description: response.ok ? null : payload?.msg || payload?.message || payload?.error_description || null,
  };
}

async function setSessionCookies(session) {
  const cookieStore = await cookies();
  const maxAge = Math.max(60, Number(session?.expires_in || 3600));
  cookieStore.set(CHAOTICA_ACCESS_COOKIE, session.access_token, { ...SESSION_COOKIE_OPTIONS, maxAge });
  if (session.refresh_token) {
    cookieStore.set(CHAOTICA_REFRESH_COOKIE, session.refresh_token, {
      ...SESSION_COOKIE_OPTIONS,
      maxAge: TRUSTED_DEVICE_TTL_SECONDS,
    });
  }
  cookieStore.delete(LEGACY_CHAOTICA_ACCESS_COOKIE);
  cookieStore.delete(LEGACY_CHAOTICA_REFRESH_COOKIE);
}

async function refreshChaoticaSupabaseSession(refreshToken) {
  const config = getSupabaseAuthConfig();
  const cleanRefreshToken = cleanText(refreshToken);
  if (!config.configured) return { ok: false, configured: false, status: 503, error: 'supabase_auth_not_configured' };
  if (!cleanRefreshToken) return { ok: false, configured: true, status: 401, error: 'missing_supabase_session_refresh_token' };

  const response = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: {
      apikey: config.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ refresh_token: cleanRefreshToken }),
    cache: 'no-store',
  });
  const refreshedSession = await parseJson(response);
  if (!response.ok || !refreshedSession?.access_token) {
    return {
      ok: false,
      configured: true,
      status: response.status || 401,
      ...getSupabaseFailure(refreshedSession, 'supabase_session_refresh_failed'),
    };
  }

  const verified = await verifySupabaseAccessToken(refreshedSession.access_token);
  if (!verified.ok) return verified;

  await setSessionCookies(refreshedSession);
  return { ...verified, authorization: 'refreshed_session' };
}

export async function establishChaoticaSupabaseSession({ accessToken, refreshToken, expiresIn } = {}) {
  const verified = await verifySupabaseAccessToken(cleanText(accessToken));
  if (!verified.ok) {
    return {
      ok: false,
      configured: verified.configured !== false,
      status: verified.status || 401,
      error: verified.error || 'passkey_session_check_failed',
      error_description: verified.error_description || null,
    };
  }

  await setSessionCookies({
    access_token: cleanText(accessToken),
    refresh_token: cleanText(refreshToken),
    expires_in: Number(expiresIn || 3600),
  });
  return { ok: true, configured: true, authorization: 'passkey' };
}

export async function sendChaoticaEmailOtp(email) {
  const config = getSupabaseAuthConfig();
  await clearChaoticaSupabaseCookies();
  if (!config.configured) return { ok: false, configured: false, status: 503, error: 'supabase_auth_not_configured' };
  if (!ownerEmailMatches(email, config.ownerEmail)) {
    return { ok: false, configured: true, status: 403, error: 'owner_authorization_only', message: 'Owner authorization only.' };
  }

  const response = await fetch(`${config.supabaseUrl}/auth/v1/otp`, {
    method: 'POST',
    headers: {
      apikey: config.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: normalizeEmail(email), create_user: false }),
    cache: 'no-store',
  });
  const payload = await parseJson(response);
  if (!response.ok) return { ok: false, configured: true, status: response.status, ...getSupabaseFailure(payload, 'email_otp_send_failed') };
  return { ok: true, configured: true };
}

export async function verifyChaoticaEmailOtp(email, token) {
  const config = getSupabaseAuthConfig();
  await clearChaoticaSupabaseCookies();
  if (!config.configured) return { ok: false, configured: false, status: 503, error: 'supabase_auth_not_configured' };
  if (!ownerEmailMatches(email, config.ownerEmail)) {
    return { ok: false, configured: true, status: 403, error: 'owner_authorization_only', message: 'Owner authorization only.' };
  }

  const response = await fetch(`${config.supabaseUrl}/auth/v1/verify`, {
    method: 'POST',
    headers: {
      apikey: config.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: normalizeEmail(email), token: cleanText(token), type: 'email' }),
    cache: 'no-store',
  });
  const payload = await parseJson(response);
  if (!response.ok || !payload?.access_token) {
    return { ok: false, configured: true, status: response.status, ...getSupabaseFailure(payload, 'email_otp_verify_failed') };
  }

  const verified = await verifySupabaseAccessToken(payload.access_token);
  if (!verified.ok) {
    return {
      ok: false,
      configured: true,
      status: verified.status || 401,
      error: verified.error || 'verified_session_check_failed',
      error_description: verified.error_description || null,
    };
  }

  return {
    ok: true,
    configured: true,
    session: {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token,
      expiresIn: payload.expires_in,
    },
  };
}

export async function getChaoticaSession() {
  const config = getSupabaseAuthConfig();
  if (!config.configured) return { ok: false, configured: false, error: 'supabase_auth_not_configured' };

  const cookieStore = await cookies();
  const accessToken = cookieStore.get(CHAOTICA_ACCESS_COOKIE)?.value;
  const refreshToken = cookieStore.get(CHAOTICA_REFRESH_COOKIE)?.value;
  const legacyAccessToken = cookieStore.get(LEGACY_CHAOTICA_ACCESS_COOKIE)?.value;
  const legacyRefreshToken = cookieStore.get(LEGACY_CHAOTICA_REFRESH_COOKIE)?.value;

  if (accessToken) {
    const verified = await verifySupabaseAccessToken(accessToken);
    if (verified.ok) return verified;
  }

  if (refreshToken) {
    const refreshed = await refreshChaoticaSupabaseSession(refreshToken);
    if (refreshed.ok) return refreshed;
    await clearChaoticaAuthCookies();
    return refreshed;
  }

  if (accessToken || legacyAccessToken || legacyRefreshToken) await clearChaoticaAuthCookies();
  return {
    ok: false,
    configured: true,
    status: 401,
    error: accessToken ? 'invalid_supabase_session_access_token' : 'missing_supabase_session_access_token',
  };
}
