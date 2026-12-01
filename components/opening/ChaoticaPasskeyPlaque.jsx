'use client';

import { useEffect, useState } from 'react';
import {
  browserSupportsPasskeys,
  getChaoticaPasskeyClient,
  storePasskeySession,
} from '../../src/client/chaoticaPasskeyClient';

function readablePasskeyError(error) {
  const code = String(error?.code || error?.error_code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  if (code.includes('ceremony_aborted') || message.includes('abort')) return 'TOUCH ID WAS CLOSED. TAP AGAIN WHEN READY.';
  if (message.includes('not allowed') || message.includes('timed out')) return 'TOUCH ID DID NOT FINISH. TAP AGAIN WHEN READY.';
  if (message.includes('already') || message.includes('excludecredential')) return 'THIS PASSKEY ALREADY EXISTS. USE TOUCH ID TO ENTER.';
  if (message.includes('origin') || message.includes('relying party')) return 'THE PASSKEY DOMAIN NEEDS TO BE VERIFIED BEFORE TOUCH ID CAN OPEN CHAOTICA.';
  return error?.message || 'THE PASSKEY CEREMONY COULD NOT FINISH.';
}

export default function ChaoticaPasskeyPlaque({ mode = 'signin', onAuthorized }) {
  const [supported, setSupported] = useState(true);
  const [setupCodeSent, setSetupCodeSent] = useState(false);
  const [setupCode, setSetupCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => setSupported(browserSupportsPasskeys()), []);

  const signIn = async () => {
    if (busy) return;
    setBusy(true);
    setStatus('TOUCH ID IS READY. COMPLETE THE MACBOOK PROMPT.');
    try {
      const supabase = getChaoticaPasskeyClient();
      const { data, error } = await supabase.auth.signInWithPasskey();
      if (error) throw error;
      await storePasskeySession(data?.session);
      setStatus('PASSKEY VERIFIED. CHAOTICA IS OPENING.');
      onAuthorized?.();
    } catch (error) {
      setStatus(readablePasskeyError(error));
    } finally {
      setBusy(false);
    }
  };

  const sendSetupCode = async () => {
    if (busy) return;
    setBusy(true);
    setStatus('SENDING THE ONE-TIME PASSKEY SETUP CODE.');
    try {
      const response = await fetch('/api/chaotica-auth/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error_description || payload?.message || payload?.error || 'THE SETUP CODE COULD NOT BE SENT.');
      setSetupCodeSent(true);
      setStatus('CHECK YOUR EMAIL ONCE FOR THE SIX-DIGIT SETUP CODE.');
    } catch (error) {
      setStatus(error?.message || 'THE SETUP CODE COULD NOT BE SENT.');
    } finally {
      setBusy(false);
    }
  };

  const registerPasskey = async (event) => {
    event.preventDefault();
    if (busy || setupCode.length < 6) return;
    setBusy(true);
    setStatus('VERIFYING THE SETUP CODE.');
    try {
      const response = await fetch('/api/chaotica-auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: setupCode }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.session?.accessToken) {
        throw new Error(payload?.error_description || payload?.message || payload?.error || 'THAT SETUP CODE COULD NOT BE VERIFIED.');
      }

      const supabase = getChaoticaPasskeyClient();
      const { error: sessionError } = await supabase.auth.setSession({
        access_token: payload.session.accessToken,
        refresh_token: payload.session.refreshToken,
      });
      if (sessionError) throw sessionError;

      setStatus('CREATE THE TOUCH ID PASSKEY IN THE MACBOOK PROMPT.');
      const { data: passkey, error: passkeyError } = await supabase.auth.registerPasskey();
      if (passkeyError) throw passkeyError;
      if (passkey?.id) {
        await supabase.auth.passkey.update({
          passkeyId: passkey.id,
          friendlyName: 'Mista.Thicc MacBook',
        }).catch(() => null);
      }
      setStatus('PASSKEY CREATED. USE TOUCH ID ONCE MORE TO PROVE IT.');
      const { data: proof, error: proofError } = await supabase.auth.signInWithPasskey();
      if (proofError) throw proofError;
      await storePasskeySession(proof?.session);
      setSetupCode('');
      setStatus('TOUCH ID PASSKEY CREATED. CHAOTICA IS OPENING.');
      onAuthorized?.();
    } catch (error) {
      setStatus(readablePasskeyError(error));
    } finally {
      setBusy(false);
    }
  };

  if (!supported) {
    return (
      <section className="chaotica-auth-plaque chaotica-passkey-plaque" aria-label="CHAOTICA passkey gate">
        <strong>TOUCH ID IS REQUIRED</strong>
        <span role="alert">OPEN CHAOTICA IN SAFARI ON YOUR MACBOOK TO USE THE PASSKEY.</span>
      </section>
    );
  }

  if (mode === 'enroll') {
    return (
      <section className="chaotica-auth-plaque chaotica-passkey-plaque" aria-label="Create CHAOTICA Touch ID passkey">
        <strong>MAKE TOUCH ID THE ONLY KEY</strong>
        {!setupCodeSent ? (
          <button type="button" className="chaotica-passkey-action" onClick={sendSetupCode} disabled={busy}>
            {busy ? 'SENDING SETUP CODE…' : 'START ONE-TIME SETUP'}
          </button>
        ) : (
          <form className="chaotica-passkey-code-form" onSubmit={registerPasskey}>
            <label className="chaotica-visually-hidden" htmlFor="chaotica-passkey-code">SIX-DIGIT SETUP CODE</label>
            <input
              id="chaotica-passkey-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={8}
              value={setupCode}
              onChange={(event) => setSetupCode(event.target.value.replace(/\D/g, ''))}
              placeholder="SETUP CODE"
              autoFocus
              required
            />
            <button className="chaotica-auth-seal" type="submit" disabled={busy || setupCode.length < 6} aria-label="CREATE TOUCH ID PASSKEY">
              <span aria-hidden="true">◆</span>
            </button>
          </form>
        )}
        <button type="button" className="chaotica-passkey-existing" onClick={signIn} disabled={busy}>
          I ALREADY MADE IT — USE TOUCH ID
        </button>
        {status ? <span role="status">{status}</span> : null}
      </section>
    );
  }

  return (
    <section className="chaotica-auth-plaque chaotica-passkey-plaque" aria-label="CHAOTICA passkey gate">
      <strong>YOUR PRESENCE IS THE KEY</strong>
      <button type="button" className="chaotica-passkey-action" onClick={signIn} disabled={busy} autoFocus>
        {busy ? 'WAITING FOR TOUCH ID…' : 'ENTER WITH TOUCH ID'}
      </button>
      {status ? <span role="status">{status}</span> : null}
    </section>
  );
}
