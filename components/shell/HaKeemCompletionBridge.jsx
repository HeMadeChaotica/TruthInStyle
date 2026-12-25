'use client';

import { useEffect } from 'react';
import { buildHakeemCompletionSnapshot } from '../../lib/hakeem/completionMonitor';
import { getLocalDateKey } from '../../lib/theAssurer/localDateKey';
import { getSelectedSummationDate, readAssurerDayForSummation, SUMMATION_ACTIVE_DAY_CHANGED_EVENT } from '../../src/services/summationService';

const STATUS_EVENT_NAME = 'truthinstyle-hakeem-status';
const REFRESH_INTERVAL_MS = 60_000;
const SOURCE_ROUTES = new Set(['/the-assurer', '/da-eater', '/thicc-fitt', '/remember-me']);

function publishStatus(snapshot) {
  window.ChaoticaNativeHakeem?.update(snapshot);
  window.dispatchEvent(new CustomEvent(STATUS_EVENT_NAME, { detail: snapshot }));
}

export default function HaKeemCompletionBridge() {
  useEffect(() => {
    let active = true;
    let running = false;
    let pending = false;
    let editTimer;

    const refresh = async () => {
      if (running) { pending = true; return; }
      running = true;
      try {
        const dayPayload = await readAssurerDayForSummation(getSelectedSummationDate());
        if (active && !pending && dayPayload.sourceDate === getLocalDateKey(getSelectedSummationDate())) {
          publishStatus(buildHakeemCompletionSnapshot(dayPayload));
        }
      } catch (error) {
        console.warn('HaKeem completion snapshot unavailable.', error);
      } finally {
        running = false;
        if (pending && active) {
          pending = false;
          void refresh();
        }
      }
    };

    const refreshAfterSave = () => {
      if (!SOURCE_ROUTES.has(window.location.pathname)) return;
      window.clearTimeout(editTimer);
      editTimer = window.setTimeout(refresh, 500);
    };

    const publishMediaState = () => {
      const playing = Array.from(document.querySelectorAll('video')).some((video) => (
        !video.paused && !video.ended && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
      ));
      window.ChaoticaNativeHakeem?.mediaPlaying?.(playing);
    };

    void refresh();
    publishMediaState();
    const timer = window.setInterval(() => { void refresh(); }, REFRESH_INTERVAL_MS);
    window.addEventListener('truthinstyle-cloud-state-hydrated', refresh);
    window.addEventListener('storage', refresh);
    window.addEventListener(SUMMATION_ACTIVE_DAY_CHANGED_EVENT, refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('input', refreshAfterSave, true);
    document.addEventListener('change', refreshAfterSave, true);
    document.addEventListener('click', refreshAfterSave, true);
    document.addEventListener('play', publishMediaState, true);
    document.addEventListener('pause', publishMediaState, true);
    document.addEventListener('ended', publishMediaState, true);
    document.addEventListener('emptied', publishMediaState, true);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearTimeout(editTimer);
      window.removeEventListener('truthinstyle-cloud-state-hydrated', refresh);
      window.removeEventListener('storage', refresh);
      window.removeEventListener(SUMMATION_ACTIVE_DAY_CHANGED_EVENT, refresh);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('input', refreshAfterSave, true);
      document.removeEventListener('change', refreshAfterSave, true);
      document.removeEventListener('click', refreshAfterSave, true);
      document.removeEventListener('play', publishMediaState, true);
      document.removeEventListener('pause', publishMediaState, true);
      document.removeEventListener('ended', publishMediaState, true);
      document.removeEventListener('emptied', publishMediaState, true);
      window.ChaoticaNativeHakeem?.mediaPlaying?.(false);
    };
  }, []);

  return null;
}
