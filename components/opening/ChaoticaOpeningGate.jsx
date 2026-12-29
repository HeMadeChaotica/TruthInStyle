'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ChaoticaPasskeyPlaque from './ChaoticaPasskeyPlaque';

const OATH_TEXT = 'Eugene this is your safest place. Tell it all! Tell it true! Tell it so you will remember how you got through';
const OATH_PHRASES = ['safest place', 'tell it all', 'tell it true', 'remember how you got through'];
const OPENING_ART_WAIT_MS = 700;
const OPENING_ANIMATION_MS = 650;
const SESSION_CHECK_TIMEOUT_MS = 8_000;
const DASHBOARD_LOAD_TIMEOUT_MS = 12_000;
const ENTRY_PROBLEM = 'CHAOTICA COULD NOT OPEN THE DASHBOARD.';
const SCENE_BY_PHASE = {
  password: '/opening/chaotica-opening-dormant-v1.webp',
  oath: '/opening/chaotica-opening-awakened-v1.png',
  opening: '/opening/chaotica-opening-opened-v1.webp',
};

function normalize(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function countMatchedPhrases(value) {
  const normalized = normalize(value);
  return OATH_PHRASES.filter((phrase) => normalized.includes(phrase)).length;
}

export default function ChaoticaOpeningGate() {
  const recognitionRef = useRef(null);
  const releaseStartedRef = useRef(false);
  const phaseRef = useRef('password');
  const acceptedRef = useRef(false);
  const [phase, setPhase] = useState('password');
  const [openingScene, setOpeningScene] = useState('loading');
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [releaseRequested, setReleaseRequested] = useState(false);
  const [navigationPending, setNavigationPending] = useState(false);
  const [heardOath, setHeardOath] = useState('');
  const [message, setMessage] = useState('');
  const [speechSupported, setSpeechSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [speechLevel, setSpeechLevel] = useState(0);
  const visualPhase = phase === 'passkey' || phase === 'connection-error' ? 'password' : phase;

  const oathPiecesHeard = countMatchedPhrases(heardOath);
  const spokenOathIsAccepted = oathPiecesHeard >= 3;
  phaseRef.current = phase;
  acceptedRef.current = spokenOathIsAccepted;

  const openDashboard = useCallback(() => {
    setMessage('OPENING THE.ASSURER…');
    setNavigationPending(true);
    window.location.replace('/the-assurer?from=opening');
  }, []);

  useEffect(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    setSpeechSupported(Boolean(window.ChaoticaNativeSpeech?.start || SpeechRecognition));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (sessionAttempt === 0 && params.get('opening') === 'retry') {
      setMessage(ENTRY_PROBLEM);
      setPhase('connection-error');
      return undefined;
    }
    let cancelled = false;
    const authorize = () => {
      setMessage('TOUCH ID IS TRUE. PREPARING CHAOTICA.');
      setReleaseRequested(true);
    };
    if (window.ChaoticaNativeSessionManaged && params.get('native-opening') === '1') {
      window.addEventListener('chaotica-native-session-verified', authorize);
      if (window.ChaoticaNativeSessionVerified) authorize();
      return () => window.removeEventListener('chaotica-native-session-verified', authorize);
    }

    const controller = new AbortController();
    const deadline = window.setTimeout(() => controller.abort(), SESSION_CHECK_TIMEOUT_MS);
    const inspectGate = async () => {
      try {
        const response = await fetch('/api/chaotica-auth/session', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Session check failed');
        const payload = await response.json();
        if (cancelled) return;
        if (payload.authorized === true) {
          authorize();
          return;
        }
        setPhase('passkey');
      } catch {
        if (!cancelled) {
          setMessage('CHAOTICA COULD NOT REACH YOUR SESSION.');
          setPhase('connection-error');
        }
      } finally {
        window.clearTimeout(deadline);
      }
    };
    inspectGate();
    return () => {
      cancelled = true;
      window.clearTimeout(deadline);
      controller.abort();
    };
  }, [sessionAttempt]);

  useEffect(() => {
    if (!releaseRequested) return undefined;
    const releaseGate = () => {
      if (releaseStartedRef.current) return;
      releaseStartedRef.current = true;
      if (openingScene === 'ready') {
        setMessage('TOUCH ID IS TRUE. CHAOTICA IS OPENING.');
        setPhase('opening');
      } else {
        openDashboard();
      }
    };
    if (openingScene !== 'loading') {
      releaseGate();
      return undefined;
    }
    const timer = window.setTimeout(releaseGate, OPENING_ART_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [openDashboard, openingScene, releaseRequested]);

  useEffect(() => {
    if (!navigationPending) return undefined;
    const timer = window.setTimeout(() => {
      setMessage(ENTRY_PROBLEM);
      setPhase('connection-error');
    }, DASHBOARD_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [navigationPending]);

  useEffect(() => () => {
    recognitionRef.current?.stop?.();
    window.ChaoticaNativeSpeech?.stop?.();
  }, []);

  useEffect(() => {
    const onNativeSpeech = (event) => {
      const detail = event.detail || {};
      if (detail.type === 'result' && detail.transcript) {
        setHeardOath((current) => {
          const next = String(detail.transcript);
          return normalize(next).includes(normalize(current)) ? next : `${current} ${next}`.trim();
        });
        setMessage(`THE SEAL HEARD: ${detail.transcript}`);
      }
      if (detail.type === 'listening') {
        setListening(true);
        setMessage('CHAOTICA IS LISTENING. SPEAK THE OATH.');
      }
      if (detail.type === 'ended' && phaseRef.current === 'oath') {
        setListening(false);
        setMessage('LISTENING STOPPED. TAP TO LISTEN AGAIN.');
      }
      if (detail.type === 'level') setSpeechLevel(Math.max(0, Math.min(1, Number(detail.level) || 0)));
      if (detail.type === 'quiet') setMessage('THE SEAL CANNOT HEAR WORDS YET. SPEAK CLOSER TO THE MACBOOK MICROPHONE.');
      if (detail.type === 'error') {
        setListening(false);
        setSpeechLevel(0);
        setMessage(detail.message || 'THE SPOKEN OATH LISTENER COULD NOT START.');
      }
    };
    window.addEventListener('chaotica-native-speech', onNativeSpeech);
    return () => window.removeEventListener('chaotica-native-speech', onNativeSpeech);
  }, []);

  useEffect(() => {
    if (phase !== 'oath') return undefined;
    setHeardOath('');
    setSpeechLevel(0);
    setListening(false);
    setMessage('TAP TO LISTEN, THEN SPEAK THE OATH.');
    return undefined;
  }, [phase]);

  useEffect(() => {
    if (phase !== 'oath' || !spokenOathIsAccepted) return undefined;
    recognitionRef.current?.stop?.();
    window.ChaoticaNativeSpeech?.stop?.();
    setListening(false);
    setSpeechLevel(0);
    setMessage('THE OATH HAS BEEN HEARD AND ACCEPTED. CHAOTICA IS OPENING.');
    setPhase('opening');
  }, [phase, spokenOathIsAccepted]);

  useEffect(() => {
    if (phase !== 'opening') return undefined;
    const timer = window.setTimeout(openDashboard, OPENING_ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [openDashboard, phase]);

  function startSpeech() {
    if (phaseRef.current !== 'oath' || acceptedRef.current) return;
    if (window.ChaoticaNativeSpeech?.start) {
      setListening(true);
      setMessage('CHAOTICA IS LISTENING. SPEAK THE OATH.');
      window.ChaoticaNativeSpeech.start();
      return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setMessage('SPOKEN OATH IS UNAVAILABLE IN THIS BROWSER. OPEN CHAOTICA DESKTOP.');
      return;
    }
    recognitionRef.current?.stop?.();
    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results).map((result) => result[0]?.transcript || '').join(' ');
      setHeardOath((current) => {
        const next = String(transcript);
        return normalize(next).includes(normalize(current)) ? next : `${current} ${next}`.trim();
      });
      if (normalize(transcript)) setMessage('THE OATH HAS BEEN HEARD. KEEP SPEAKING.');
    };
    recognition.onend = () => {
      setListening(false);
      if (!acceptedRef.current) setMessage('LISTENING STOPPED. TAP TO LISTEN AGAIN.');
    };
    recognition.onerror = (event) => {
      setListening(false);
      const error = event?.error || 'unknown';
      if (['not-allowed', 'service-not-allowed'].includes(error)) {
        setMessage('MICROPHONE ACCESS IS BLOCKED. ALLOW IT, THEN TAP TO LISTEN AGAIN.');
      } else if (error === 'audio-capture') {
        setMessage('NO MICROPHONE AUDIO WAS FOUND. CHECK THE INPUT, THEN TAP TO TRY AGAIN.');
      } else if (error === 'no-speech') {
        setMessage('NO WORDS WERE HEARD. TAP TO LISTEN AGAIN AND SPEAK CLOSER TO THE MICROPHONE.');
      } else if (error === 'network') {
        setMessage('VOICE RECOGNITION COULD NOT CONNECT. TAP TO TRY AGAIN.');
      } else {
        setMessage('THE LISTENER STOPPED. TAP TO TRY AGAIN.');
      }
    };
    recognitionRef.current = recognition;
    setListening(true);
    try {
      recognition.start();
    } catch {
      setListening(false);
      setMessage('THE LISTENER COULD NOT START. TAP TO TRY AGAIN.');
    }
  }

  function enterWithoutVoice() {
    recognitionRef.current?.stop?.();
    window.ChaoticaNativeSpeech?.stop?.();
    setListening(false);
    setSpeechLevel(0);
    setMessage('THE PASSWORD IS TRUE. CHAOTICA IS OPENING.');
    setPhase('opening');
  }

  return (
    <main className="chaotica-opening" data-phase={visualPhase}>
      <div className="chaotica-opening-scenes" aria-hidden="true">
        {Object.entries(SCENE_BY_PHASE).filter(([scene]) => scene !== 'oath' || phase === 'oath').map(([scene, source]) => (
          <img
            key={scene}
            className={`chaotica-opening-scene chaotica-opening-scene-${scene}`}
            src={source}
            alt=""
            draggable={false}
            onLoad={scene === 'opening' ? () => setOpeningScene('ready') : undefined}
            onError={scene === 'opening' ? () => setOpeningScene('unavailable') : undefined}
          />
        ))}
      </div>
      {phase === 'passkey' ? (
        <ChaoticaPasskeyPlaque
          onAuthorized={() => {
            setMessage('TOUCH ID IS TRUE. PREPARING CHAOTICA.');
            setReleaseRequested(true);
          }}
        />
      ) : null}
      {phase === 'oath' ? (
        <section className="chaotica-oath" aria-label="Opening oath">
          <p>{OATH_TEXT}</p>
          <div className="chaotica-oath-listener" data-listening={listening} style={{ '--chaotica-voice-level': speechLevel }} aria-live="polite">
            <span className="chaotica-oath-listener-orb" aria-hidden="true" />
            <strong>{listening ? 'LISTENING' : 'READY'}</strong>
            <span className="chaotica-oath-crystals" aria-label={`${oathPiecesHeard} oath pieces heard`}>
              {[0, 1, 2].map((index) => <b key={index} data-heard={index < oathPiecesHeard} />)}
            </span>
            <i aria-hidden="true"><b /><b /><b /><b /><b /></i>
          </div>
          <div className="chaotica-oath-actions">
            <button
              type="button"
              className="chaotica-oath-listen-button"
              onClick={startSpeech}
              disabled={!speechSupported || spokenOathIsAccepted}
            >
              {!speechSupported ? 'VOICE UNAVAILABLE IN THIS BROWSER' : listening ? 'RESTART LISTENING' : 'TAP TO LISTEN'}
            </button>
            <button type="button" className="chaotica-oath-enter-button" onClick={enterWithoutVoice}>
              ENTER CHAOTICA
            </button>
          </div>
          {!speechSupported ? <span className="chaotica-visually-hidden">SPOKEN OATH IS UNAVAILABLE IN THIS BROWSER.</span> : null}
        </section>
      ) : null}
      {message ? <div className="chaotica-opening-status" role="status">{message}
        {phase === 'connection-error' ? <button type="button" className="chaotica-oath-enter-button" onClick={() => {
          releaseStartedRef.current = false;
          setReleaseRequested(false);
          setNavigationPending(false);
          setPhase('password');
          setMessage('CHECKING YOUR CHAOTICA SESSION…');
          setSessionAttempt((value) => value + 1);
        }}>TRY AGAIN</button> : null}
      </div> : null}
    </main>
  );
}
