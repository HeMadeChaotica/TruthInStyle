import { createHash } from 'node:crypto';
import {
  clearChaoticaSupabaseCookies,
  establishChaoticaSupabaseSession,
  getSupabaseAuthConfig,
} from './chaoticaSupabaseAuth';

function cleanText(value) {
  return String(value || '').trim();
}

function hashBootstrapToken(token) {
  return createHash('sha256').update(cleanText(token)).digest('hex');
}

async function parseJson(response) {
  return response.json().catch(() => null);
}

export async function consumeTrustedDeviceBootstrap(token) {
  const cleanToken = cleanText(token);
  const serviceRoleKey = cleanText(process.env.SUPABASE_SERVICE_ROLE_KEY);
  const config = getSupabaseAuthConfig();
  if (!cleanToken || !serviceRoleKey || !config.configured) {
    return { ok: false, status: 404, error: 'trusted_device_link_unavailable' };
  }

  const tokenHash = hashBootstrapToken(cleanToken);
  const adminHeaders = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
  };
  const lookup = await fetch(
    `${config.supabaseUrl}/rest/v1/chaotica_trusted_device_bootstraps?token_hash=eq.${tokenHash}&used_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=id&limit=1`,
    { headers: adminHeaders, cache: 'no-store' },
  );
  const records = await parseJson(lookup);
  const record = Array.isArray(records) ? records[0] : null;
  if (!lookup.ok || !record?.id) {
    return { ok: false, status: 401, error: 'trusted_device_link_invalid_or_expired' };
  }

  const generated = await fetch(`${config.supabaseUrl}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ type: 'magiclink', email: config.ownerEmail }),
    cache: 'no-store',
  });
  const generatedPayload = await parseJson(generated);
  const tokenHashFromLink = cleanText(generatedPayload?.properties?.hashed_token || generatedPayload?.hashed_token);
  if (!generated.ok || !tokenHashFromLink) {
    return { ok: false, status: 502, error: 'trusted_device_session_generation_failed' };
  }

  const verified = await fetch(`${config.supabaseUrl}/auth/v1/verify`, {
    method: 'POST',
    headers: {
      apikey: config.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ type: 'magiclink', token_hash: tokenHashFromLink }),
    cache: 'no-store',
  });
  const session = await parseJson(verified);
  if (!verified.ok || !session?.access_token) {
    return { ok: false, status: 502, error: 'trusted_device_session_verification_failed' };
  }

  const established = await establishChaoticaSupabaseSession({
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    expiresIn: session.expires_in,
  });
  if (!established.ok) return established;

  const claim = await fetch(
    `${config.supabaseUrl}/rest/v1/chaotica_trusted_device_bootstraps?id=eq.${record.id}&used_at=is.null`,
    {
      method: 'PATCH',
      headers: { ...adminHeaders, Prefer: 'return=representation' },
      body: JSON.stringify({ used_at: new Date().toISOString() }),
      cache: 'no-store',
    },
  );
  const claimedRecords = await parseJson(claim);
  if (!claim.ok || !Array.isArray(claimedRecords) || claimedRecords.length !== 1) {
    await clearChaoticaSupabaseCookies();
    return { ok: false, status: 401, error: 'trusted_device_link_already_used' };
  }

  return { ok: true, status: 200 };
}
