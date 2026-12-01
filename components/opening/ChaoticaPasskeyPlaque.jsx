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

export default function ChaoticaPasskeyPlaque({ onAuthorized }) {
  const [supported, setSupported] = useState(true);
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

  if (!supported) {
    return (
      <section className="chaotica-auth-plaque chaotica-passkey-plaque" aria-label="CHAOTICA passkey gate">
        <strong>TOUCH ID IS REQUIRED</strong>
        <span role="alert">OPEN CHAOTICA IN SAFARI ON YOUR MACBOOK TO USE THE PASSKEY.</span>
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
