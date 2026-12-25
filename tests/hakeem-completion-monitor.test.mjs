import test from 'node:test';
import assert from 'node:assert/strict';

const { buildHakeemCompletionSnapshot, HAKEEM_FOLLOW_UP_MS } = await import('../lib/hakeem/completionMonitor.js');

const completeAvailability = {
  title: true,
  mood: true,
  era: true,
  singlenessLevel: true,
  location: true,
  headHummer: true,
  assuredThoughts: true,
  pennyAnswers: true,
  mealLog: true,
  daEaterDetails: true,
  thiccFitt: true,
  rememberMeEvents: true,
  momentCards: true,
};

test('HaKeem reports a complete day without interrupting', () => {
  const snapshot = buildHakeemCompletionSnapshot({ sourceAvailability: completeAvailability }, {
    now: new Date('2026-12-17T09:00:00-06:00'),
  });

  assert.equal(snapshot.completionPercent, 100);
  assert.deepEqual(snapshot.missingItems, []);
  assert.equal(snapshot.shouldInterrupt, false);
  assert.equal(snapshot.prioritizedPrompt, '');
  assert.equal(snapshot.route, '/the-summation');
});

test('saved fields are omitted from reminders and backfill dates stay quiet', () => {
  const now = new Date(2026, 11, 25, 10);
  const sourceAvailability = { ...completeAvailability, mealLog: false };
  const backfill = buildHakeemCompletionSnapshot({ sourceDate: '2026-12-09', sourceAvailability }, { now });
  const today = buildHakeemCompletionSnapshot({ sourceDate: '2026-12-25', sourceAvailability }, { now });
  assert.equal(backfill.sourceDate, '2026-12-09');
  assert.deepEqual(backfill.missingItems, ['DA.EATER meal log']);
  assert.equal(backfill.shouldInterrupt, false);
  assert.equal(today.shouldInterrupt, true);
  assert.deepEqual(today.missingItems, backfill.missingItems);
});

test('Title of the Day is the first early-day gap', () => {
  const snapshot = buildHakeemCompletionSnapshot({
    sourceAvailability: { ...completeAvailability, title: false },
  }, { now: new Date('2026-12-17T09:00:00-06:00') });

  assert.equal(snapshot.completionPercent, 86);
  assert.equal(snapshot.missingItems[0], 'Title of the Day');
  assert.equal(snapshot.route, '/the-assurer');
  assert.match(snapshot.prioritizedPrompt, /still needs a name/i);
  assert.equal(snapshot.shouldInterrupt, true);
});

test('Meal prompting stays data-aware instead of assuming a named meal', () => {
  const snapshot = buildHakeemCompletionSnapshot({
    sourceAvailability: { ...completeAvailability, mealLog: false },
  }, { now: new Date('2026-12-17T10:30:00-06:00') });

  assert.equal(snapshot.route, '/da-eater');
  assert.match(snapshot.prioritizedPrompt, /what have you had so far/i);
  assert.doesNotMatch(snapshot.prioritizedPrompt, /you missed breakfast|must eat/i);
});

test('A delivered prompt waits fifteen minutes before repeating', () => {
  const now = new Date('2026-12-17T09:10:00-06:00');
  const first = buildHakeemCompletionSnapshot({
    sourceAvailability: { ...completeAvailability, title: false },
  }, { now });
  const repeated = buildHakeemCompletionSnapshot({
    sourceAvailability: { ...completeAvailability, title: false },
  }, {
    now: new Date(now.getTime() + HAKEEM_FOLLOW_UP_MS - 1),
    lastPromptState: { prompt: first.prioritizedPrompt, promptedAt: now.toISOString() },
  });
  const due = buildHakeemCompletionSnapshot({
    sourceAvailability: { ...completeAvailability, title: false },
  }, {
    now: new Date(now.getTime() + HAKEEM_FOLLOW_UP_MS),
    lastPromptState: { prompt: first.prioritizedPrompt, promptedAt: now.toISOString() },
  });

  assert.equal(repeated.shouldInterrupt, false);
  assert.equal(due.shouldInterrupt, true);
});

test('The native snapshot exposes only the compact approved contract', () => {
  const snapshot = buildHakeemCompletionSnapshot({
    sourceAvailability: { ...completeAvailability, assuredThoughts: false },
    assuredThoughts: 'private raw journal text must not leave the web app',
  }, { now: new Date('2026-12-17T19:00:00-06:00') });

  assert.deepEqual(Object.keys(snapshot), [
    'completionPercent',
    'missingItems',
    'prioritizedPrompt',
    'route',
    'updatedAt',
    'followUpAt',
    'shouldInterrupt',
  ]);
  assert.doesNotMatch(JSON.stringify(snapshot), /private raw journal/i);
});
