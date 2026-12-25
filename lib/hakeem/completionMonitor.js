export const HAKEEM_FOLLOW_UP_MS = 15 * 60 * 1000;

const SIGNALS = Object.freeze([
  { key: 'title', label: 'Title of the Day', route: '/the-assurer', weight: 14 },
  { key: 'mood', label: 'Mood', route: '/the-assurer', weight: 7 },
  { key: 'era', label: 'Era', route: '/the-assurer', weight: 5 },
  { key: 'singlenessLevel', label: 'Singleness Level', route: '/the-assurer', weight: 3 },
  { key: 'location', label: 'Location', route: '/the-assurer', weight: 5 },
  { key: 'headHummer', label: 'Head Hummer', route: '/the-assurer', weight: 5 },
  { key: 'assuredThoughts', label: 'Assured Thoughts', route: '/the-assurer', weight: 13 },
  { key: 'pennyAnswers', label: 'Penny for Your Thoughts answers', route: '/the-assurer', weight: 10 },
  { key: 'mealLog', label: 'DA.EATER meal log', route: '/da-eater', weight: 14 },
  { key: 'daEaterDetails', label: 'DA.EATER supporting details', route: '/da-eater', weight: 5 },
  { key: 'thiccFitt', label: 'THICC.FITT movement or recovery', route: '/thicc-fitt', weight: 8 },
  { key: 'rememberMeEvents', label: 'REMEMBER.ME day context', route: '/remember-me', weight: 5 },
  { key: 'momentCards', label: 'REMEMBER.ME standout moment', route: '/remember-me', weight: 6 },
]);

const PROMPTS = Object.freeze({
  title: "Eugene, today still needs a name. What are we calling this chapter?",
  mealLog: "Eugene, DA.EATER is still light on today’s fuel story. What have you had so far?",
  assuredThoughts: "Before this day becomes a picture, give me the thought underneath it. What truth belongs in Assured Thoughts?",
  pennyAnswers: "I’ve got the scene, but I’m missing your closing perspective. Want to answer the Penny questions with me?",
  mood: "I can see the day, but I can’t feel its temperature yet. What mood are we in?",
  era: "What era are we serving today, Eugene? The final visual needs its attitude.",
  singlenessLevel: "Give me today’s Singleness Level so the relationship energy lands accurately.",
  location: "Where did today happen? Give me the location and I’ll place the scene properly.",
  headHummer: "What song has been living in your head today? The visual needs its rhythm.",
  daEaterDetails: "The meal log is started. A little more DA.EATER detail would make the day’s fuel story sharper.",
  thiccFitt: "I’m missing the body story—training, recovery, or how you’re feeling physically. What belongs in THICC.FITT today?",
  rememberMeEvents: "Anything on today’s timeline that should survive into the final scene?",
  momentCards: "Did today give us a WOW, WTF, or PLOT TWIST worth preserving?",
});

const truthy = (value) => Boolean(value);

function availabilityFor(dayPayload = {}) {
  const source = dayPayload.sourceAvailability || {};
  const pennyAnswers = Array.isArray(dayPayload.pennyAnswers) ? dayPayload.pennyAnswers : [];
  return {
    ...source,
    pennyAnswers: source.pennyAnswers === true || pennyAnswers.length > 0,
  };
}
function priorityBoost(key, hour) {
  if (key === 'title') return hour < 12 ? 30 : 12;
  if (key === 'mealLog') return hour >= 8 ? 16 : 2;
  if (key === 'assuredThoughts') return hour >= 18 ? 18 : 1;
  if (key === 'pennyAnswers') return hour >= 20 ? 18 : 0;
  if (key === 'thiccFitt') return hour >= 17 ? 8 : 0;
  if (key === 'momentCards') return hour >= 18 ? 8 : 0;
  return 0;
}

function parseLastPrompt(lastPromptState) {
  if (!lastPromptState || typeof lastPromptState !== 'object') return null;
  const prompt = String(lastPromptState.prompt || '').trim();
  const promptedAt = Date.parse(lastPromptState.promptedAt || '');
  if (!prompt || !Number.isFinite(promptedAt)) return null;
  return { prompt, promptedAt };
}

export function buildHakeemCompletionSnapshot(dayPayload = {}, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const nowMs = now.getTime();
  const sourceDate = String(dayPayload.sourceDate || '');
  const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const isToday = !sourceDate || sourceDate === localToday;
  const availability = availabilityFor(dayPayload);
  const totalWeight = SIGNALS.reduce((sum, signal) => sum + signal.weight, 0);
  const completeWeight = SIGNALS.reduce((sum, signal) => sum + (truthy(availability[signal.key]) ? signal.weight : 0), 0);
  const completionPercent = Math.round((completeWeight / totalWeight) * 100);
  const missing = SIGNALS
    .filter((signal) => !truthy(availability[signal.key]))
    .map((signal, index) => ({
      ...signal,
      order: index,
      priority: signal.weight + priorityBoost(signal.key, now.getHours()),
    }))
    .sort((left, right) => right.priority - left.priority || left.order - right.order);
  const prioritized = missing[0] || null;
  const prioritizedPrompt = prioritized ? PROMPTS[prioritized.key] : '';
  const previous = parseLastPrompt(options.lastPromptState);
  const samePrompt = previous?.prompt === prioritizedPrompt;
  const dueAtMs = samePrompt ? previous.promptedAt + HAKEEM_FOLLOW_UP_MS : nowMs;
  const shouldInterrupt = isToday && Boolean(prioritizedPrompt) && nowMs >= dueAtMs;
  const followUpBase = shouldInterrupt ? nowMs : dueAtMs;

  return {
    ...(sourceDate ? { sourceDate } : {}),
    completionPercent,
    missingItems: missing.map((signal) => signal.label),
    prioritizedPrompt,
    route: prioritized?.route || '/the-summation',
    updatedAt: now.toISOString(),
    followUpAt: prioritizedPrompt ? new Date(followUpBase + HAKEEM_FOLLOW_UP_MS).toISOString() : '',
    shouldInterrupt,
  };
}
