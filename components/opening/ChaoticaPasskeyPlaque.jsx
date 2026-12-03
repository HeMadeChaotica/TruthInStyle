'use client';

import { useEffect, useState } from 'react';
import {
  browserHasLocalTouchIdPasskeyAccess,
  browserSupportsPasskeys,
  completePreparedPasskeyAuthentication,
  preparePasskeyAuthentication,
  storePasskeySession,
} from '../../src/client/chaoticaPasskeyClient';

function readablePasskeyError(error) {
  const code = String(error?.code || error?.error_code || '').toLowerCase();
  const causeName = String(error?.cause?.name || error?.name || '').toLowerCase();
  const message = String(error?.cause?.message || error?.message || '').toLowerCase();
  if (code.includes('ceremony_aborted') || message.includes('abort')) return 'TOUCH ID WAS CLOSED. TAP AGAIN WHEN READY.';
  if (causeName.includes('notallowed') || message.includes('not allowed') || message.includes('timed out')) {
    return 'SAFARI DID NOT RETURN YOUR ICLOUD PASSKEY. KEEP THIS WINDOW ACTIVE, TAP AGAIN, THEN USE TOUCH ID IN THE SAFARI SHEET.';
  }
  if (message.includes('already') || message.includes('excludecredential')) return 'THIS PASSKEY ALREADY EXISTS. USE TOUCH ID TO ENTER.';
  if (message.includes('origin') || message.includes('relying party')) return 'THE PASSKEY DOMAIN NEEDS TO BE VERIFIED BEFORE TOUCH ID CAN OPEN CHAOTICA.';
  return error?.message || 'THE PASSKEY CEREMONY COULD NOT FINISH.';
}

export default function ChaoticaPasskeyPlaque({ onAuthorized }) {
  const [supported, setSupported] = useState(true);
  const [localTouchId, setLocalTouchId] = useState(null);
  const [passkeyRequest, setPasskeyRequest] = useState(null);
  const [preparing, setPreparing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    let cancelled = false;
    let refreshTimer;
    const nextSupported = browserSupportsPasskeys();
    setSupported(nextSupported);
    if (!nextSupported) {
      setLocalTouchId(false);
      setPreparing(false);
      return undefined;
    }

    const prepare = async () => {
      setPreparing(true);
      const { data, error } = await preparePasskeyAuthentication();
      if (cancelled) return;
      if (error || !data) {
        setPasskeyRequest(null);
        setPreparing(false);
        setStatus(error?.message || 'TOUCH ID COULD NOT BE PREPARED. RELOAD CHAOTICA AND TRY AGAIN.');
        return;
      }
      setPasskeyRequest(data);
      setPreparing(false);
      setStatus('');
      const refreshIn = Math.max(30_000, (Number(data.expires_at || 0) * 1000) - Date.now() - 30_000);
      refreshTimer = window.setTimeout(prepare, refreshIn);
    };

    const inspectBrowser = async () => {
      const nextLocalTouchId = await browserHasLocalTouchIdPasskeyAccess();
      if (cancelled) return;
      setLocalTouchId(nextLocalTouchId);
      if (!nextLocalTouchId) {
        setPreparing(false);
        setStatus('COPY THE LINK, OPEN SAFARI, AND PASTE IT THERE. SAFARI WILL USE YOUR SAVED TOUCH ID PASSKEY.');
        return;
      }
      prepare();
    };

    inspectBrowser();
    return () => {
      cancelled = true;
      if (refreshTimer) window.clearTimeout(refreshTimer);
    };
  }, []);

  const copySafariLink = async () => {
    const safariUrl = 'https://www.tellnolies.app/';
    try {
      await window.navigator.clipboard.writeText(safariUrl);
      setStatus('LINK COPIED. OPEN SAFARI, PASTE IT, THEN USE TOUCH ID.');
    } catch {
      setStatus(`OPEN SAFARI AND ENTER ${safariUrl}`);
    }
  };

  const signIn = async () => {
    if (busy || preparing || !passkeyRequest) return;
    setBusy(true);
    setStatus('TOUCH ID IS READY. COMPLETE THE MACBOOK PROMPT.');
    try {
      const request = passkeyRequest;
      setPasskeyRequest(null);
      const { data, error } = await completePreparedPasskeyAuthentication(request);
      if (error) throw error;
      await storePasskeySession(data?.session);
      setStatus('PASSKEY VERIFIED. CHAOTICA IS OPENING.');
      onAuthorized?.();
    } catch (error) {
      setStatus(readablePasskeyError(error));
      setPreparing(true);
      const { data } = await preparePasskeyAuthentication();
      setPasskeyRequest(data || null);
      setPreparing(false);
    } finally {
      setBusy(false);
    }
  };

  if (!supported || localTouchId === false) {
    return (
      <section className="chaotica-auth-plaque chaotica-passkey-plaque" aria-label="CHAOTICA passkey gate">
        <strong>TOUCH ID NEEDS SAFARI</strong>
        <button type="button" className="chaotica-passkey-action" onClick={copySafariLink}>
          COPY SAFARI LINK
        </button>
        <span role="status">{status || 'THIS CHAT WINDOW CANNOT ACCESS THE MACBOOK TOUCH ID PASSKEY.'}</span>
      </section>
    );
  }

  return (
    <section className="chaotica-auth-plaque chaotica-passkey-plaque" aria-label="CHAOTICA passkey gate">
      <strong>YOUR PRESENCE IS THE KEY</strong>
      <button type="button" className="chaotica-passkey-action" onClick={signIn} disabled={busy || preparing || !passkeyRequest} autoFocus>
        {busy ? 'WAITING FOR TOUCH ID…' : preparing ? 'PREPARING TOUCH ID…' : 'ENTER WITH TOUCH ID'}
      </button>
      {status ? <span role="status">{status}</span> : null}
    </section>
  );
}
