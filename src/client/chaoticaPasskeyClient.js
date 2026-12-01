'use client';

import { createClient } from '@supabase/supabase-js';

let passkeyClient;

function getPublicAuthConfig() {
  const supabaseUrl = String(process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const anonKey = String(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  if (!supabaseUrl || !anonKey) throw new Error('CHAOTICA PASSKEY ACCESS IS NOT CONFIGURED.');
  return { supabaseUrl, anonKey };
}

export function browserSupportsPasskeys() {
  return typeof window !== 'undefined'
    && typeof window.PublicKeyCredential !== 'undefined'
    && Boolean(window.navigator?.credentials);
}

export function getChaoticaPasskeyClient() {
  if (passkeyClient) return passkeyClient;
  const { supabaseUrl, anonKey } = getPublicAuthConfig();
  passkeyClient = createClient(supabaseUrl, anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
  return passkeyClient;
}

export async function storePasskeySession(session) {
  if (!session?.access_token) throw new Error('THE PASSKEY DID NOT RETURN A VALID SESSION.');
  const response = await fetch('/api/chaotica-auth/passkey/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresIn: session.expires_in,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.authorized) {
    throw new Error(payload?.error_description || payload?.error || 'THE PASSKEY SESSION COULD NOT BE SEALED.');
  }
}
