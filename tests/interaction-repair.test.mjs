import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('THICC.SCHOOL hydrates deterministically so study controls remain interactive', async () => {
  const component = await readFile(new URL('../components/its-getting-thicc/ThiccSchoolPanel.jsx', import.meta.url), 'utf8');
  assert.match(component, /useState\(\(\) => createDefaultSchoolState\(\)\)/);
  assert.doesNotMatch(component, /useState\(\(\) => readThiccSchoolState\(\)\)/);
  assert.match(component, /aria-expanded=\{guideOpen\}/);
  assert.match(component, /role="region"/);
});

test('THE.ASSURER moment cards retain touch/click flip state and expanded height', async () => {
  const component = await readFile(new URL('../components/sections/TheAssurerSection.jsx', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../styles/sections/the-assurer.css', import.meta.url), 'utf8');

  assert.match(component, /onClick=\{\(\) => setFlippedType\(\(current\) => current === card\.type \? '' : card\.type\)\}/);
  assert.match(component, /aria-pressed=\{isFlipped\}/);
  assert.match(styles, /\.assurer-moment-expanded-grid\s*\{[^}]*min-height:\s*clamp\(360px,\s*52vh,\s*680px\);[^}]*align-items:\s*stretch;/s);
  assert.match(styles, /\.assurer-moment-card-expanded\s*\{[^}]*min-height:\s*clamp\(360px,\s*52vh,\s*680px\)\s*!important;[^}]*height:\s*clamp\(360px,\s*52vh,\s*680px\)\s*!important;/s);
});

test('THE.ASSURER waits for client storage before rendering date-bound text', async () => {
  const component = await readFile(new URL('../components/sections/TheAssurerSection.jsx', import.meta.url), 'utf8');

  assert.match(component, /useSyncExternalStore\(subscribeToHydrationState,\s*getClientHydrationState,\s*getServerHydrationState\)/);
  assert.match(component, /if \(!isHydrated\)\s*\{\s*return <section className="assurer-oracle-shell assurer-approved-shell"[^>]*aria-busy="true" \/>;/s);
});

test('DA.EATER waits for client storage before rendering saved daily entries', async () => {
  const component = await readFile(new URL('../components/sections/DaEaterSection.jsx', import.meta.url), 'utf8');

  assert.match(component, /useSyncExternalStore\(subscribeToHydrationState,\s*getClientHydrationState,\s*getServerHydrationState\)/);
  assert.match(component, /if \(!isHydrated\)\s*\{[\s\S]*aria-label="DA\.EATER royal kitchen stations" aria-busy="true"/);
});

test('DA.EATER keeps the royal-kitchen board compact and gives THICC.LOG usable space', async () => {
  const component = await readFile(new URL('../components/sections/DaEaterSection.jsx', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../styles/sections/da-eater.css', import.meta.url), 'utf8');

  assert.match(component, /da-eater-meal-row--type-time/);
  assert.match(component, /da-eater-meal-row--calories/);
  assert.match(component, /da-eater-meal-row--macros/);
  assert.match(component, /className=\{`da-eater-log-it\$\{mealLogFlash/);
  assert.match(component, />LOG IT<\/button>/);
  assert.match(styles, /\.da-eater-floating-deck \.crystal-summary-expand\{display:none!important\}/);
  assert.match(styles, /\.da-eater-summary-macros\{[\s\S]*grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(styles, /\.da-eater-floating-deck \.crystal-summary-tile--thicc-eats\{\s*left:35\.7%;\s*top:9\.8%;\s*width:17\.4%;\s*height:52\.7%;/s);
});

test('the control Wand travels the right edge and pauses for interaction', async () => {
  const styles = await readFile(new URL('../styles/globals.css', import.meta.url), 'utf8');

  assert.match(styles, /\.tis-rail-tab\{[^}]*animation:tis-rail-tab-travel 44s ease-in-out infinite alternate;/s);
  assert.match(styles, /\.tis-rail-tab:hover,\.tis-rail-tab:focus-visible,\.tis-rail-tab:active,\.tis-rail-tab\[aria-expanded="true"\]\{animation-play-state:paused\}/);
  assert.match(styles, /@keyframes tis-rail-tab-travel\{0%,8%\{top:[^}]+\}92%,100%\{top:calc\(100dvh - var\(--tis-rail-tab-height\)[^}]+\}\}/s);
  assert.match(styles, /@media \(prefers-reduced-motion:reduce\)\{\.tis-rail-tab\{[^}]*animation:none;/s);
});

test('CLOCK.IT owns the native Staff reminder schedule', async () => {
  const registry = await readFile(new URL('../lib/dropdowns/clockItRegistry.js', import.meta.url), 'utf8');
  const bridge = await readFile(new URL('../components/shell/NativeReminderBridge.jsx', import.meta.url), 'utf8');
  const nativeApp = await readFile(new URL('../desktop/macos/TruthInStyle/Sources/main.swift', import.meta.url), 'utf8');
  const nativeStaff = await readFile(new URL('../desktop/macos/ChaoticaShrine/Sources/main.swift', import.meta.url), 'utf8');

  assert.match(registry, /staffReminderTimes:\s*'staffReminderTimes'/);
  assert.match(registry, /summationReminderTime:\s*'summationReminderTime'/);
  assert.match(bridge, /ChaoticaNativeReminders\?\.update\(\{/);
  assert.match(nativeApp, /ChaoticaStaffReminderConfiguration\.validated/);
  assert.match(nativeStaff, /ChaoticaStaffReminderConfiguration\.load\(\)\.matches/);
  assert.doesNotMatch(nativeStaff, /\[10, 14, 18, 22\]\.contains/);
});
