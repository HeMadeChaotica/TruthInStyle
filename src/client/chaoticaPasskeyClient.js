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

export async function browserHasLocalTouchIdPasskeyAccess() {
  if (!browserSupportsPasskeys()) return false;
  const checkAvailability = window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable;
  if (typeof checkAvailability !== 'function') return false;
  try {
    return await checkAvailability.call(window.PublicKeyCredential);
  } catch {
    return false;
  }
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

function decodeBase64Url(value) {
  const base64 = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = window.atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0)).buffer;
}

function encodeBase64Url(value) {
  const bytes = new Uint8Array(value || new ArrayBuffer(0));
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function parseRequestOptions(options) {
  if (typeof window.PublicKeyCredential?.parseRequestOptionsFromJSON === 'function') {
    return window.PublicKeyCredential.parseRequestOptionsFromJSON(options);
  }
  return {
    ...options,
    challenge: decodeBase64Url(options.challenge),
    allowCredentials: options.allowCredentials?.map((credential) => ({
      ...credential,
      id: decodeBase64Url(credential.id),
    })),
  };
}

function serializeCredential(credential) {
  if (typeof credential?.toJSON === 'function') return credential.toJSON();
  return {
    id: credential.id,
    rawId: encodeBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: encodeBase64Url(credential.response.clientDataJSON),
      authenticatorData: encodeBase64Url(credential.response.authenticatorData),
      signature: encodeBase64Url(credential.response.signature),
      userHandle: credential.response.userHandle
        ? encodeBase64Url(credential.response.userHandle)
        : null,
    },
  };
}

export async function preparePasskeyAuthentication() {
  const supabase = getChaoticaPasskeyClient();
  return supabase.auth.passkey.startAuthentication();
}

export async function completePreparedPasskeyAuthentication(prepared) {
  if (!prepared?.challenge_id || !prepared?.options) {
    throw new Error('THE TOUCH ID REQUEST IS NOT READY YET.');
  }

  // Keep navigator.credentials.get() before the first await. Safari requires
  // the WebAuthn ceremony to consume the button's live user gesture.
  const credentialPromise = window.navigator.credentials.get({
    publicKey: parseRequestOptions(prepared.options),
    mediation: 'required',
  });
  const credential = await credentialPromise;
  if (!credential) throw new Error('APPLE PASSWORDS DID NOT RETURN A PASSKEY.');

  const supabase = getChaoticaPasskeyClient();
  return supabase.auth.passkey.verifyAuthentication({
    challengeId: prepared.challenge_id,
    credential: serializeCredential(credential),
  });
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
