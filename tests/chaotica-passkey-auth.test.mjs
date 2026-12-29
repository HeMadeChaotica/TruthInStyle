import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('CHAOTICA opens directly with its registered passkey', async () => {
  const gate = await readFile(new URL('../components/opening/ChaoticaOpeningGate.jsx', import.meta.url), 'utf8');
  const passkey = await readFile(new URL('../components/opening/ChaoticaPasskeyPlaque.jsx', import.meta.url), 'utf8');
  const passkeyClient = await readFile(new URL('../src/client/chaoticaPasskeyClient.js', import.meta.url), 'utf8');

  assert.match(gate, /if \(payload\.authorized === true\) \{\s*authorize\(\);\s*return;\s*\}\s*setPhase\('passkey'\)/);
  assert.match(gate, /if \(!releaseRequested\) return undefined/);
  assert.match(gate, /onLoad=\{scene === 'opening' \? \(\) => setOpeningScene\('ready'\)/);
  assert.match(gate, /onError=\{scene === 'opening' \? \(\) => setOpeningScene\('unavailable'\)/);
  assert.match(gate, /setTimeout\(releaseGate, OPENING_ART_WAIT_MS\)/);
  assert.match(gate, /else \{\s*openDashboard\(\);/);
  assert.match(gate, /setTimeout\(openDashboard, OPENING_ANIMATION_MS\)/);
  assert.match(gate, /window\.location\.replace\('\/the-assurer\?from=opening'\)/);
  assert.match(gate, /sessionAttempt === 0 && params\.get\('opening'\) === 'retry'/);
  assert.match(gate, /}, DASHBOARD_LOAD_TIMEOUT_MS\)/);
  assert.match(gate, /controller\.abort\(\), SESSION_CHECK_TIMEOUT_MS/);
  assert.match(gate, /window\.ChaoticaNativeSessionManaged/);
  assert.match(gate, /TOUCH ID IS TRUE\. CHAOTICA IS OPENING\./);
  assert.doesNotMatch(gate, /TOUCH ID IS TRUE\. SPEAK THE OATH\./);
  assert.match(gate, /<ChaoticaPasskeyPlaque/);
  assert.match(passkey, /preparePasskeyAuthentication\(\)/);
  assert.match(passkey, /completePreparedPasskeyAuthentication\(request\)/);
  assert.match(passkey, /browserHasLocalTouchIdPasskeyAccess\(\)/);
  assert.match(passkey, /COPY SAFARI LINK/);
  assert.match(passkeyClient, /isUserVerifyingPlatformAuthenticatorAvailable/);
  assert.ok(
    passkey.indexOf('browserHasLocalTouchIdPasskeyAccess()') < passkey.indexOf('prepare();'),
    'embedded browsers must be rejected before a passkey challenge can trigger the dead QR path',
  );
  assert.match(passkeyClient, /auth\.passkey\.startAuthentication\(\)/);
  assert.match(passkeyClient, /navigator\.credentials\.get\(\{/);
  assert.match(passkeyClient, /mediation: 'required'/);
  assert.match(passkeyClient, /auth\.passkey\.verifyAuthentication/);
  assert.ok(
    passkeyClient.indexOf('navigator.credentials.get({') < passkeyClient.indexOf('const credential = await credentialPromise'),
    'Safari must receive the WebAuthn request before the first await consumes the button gesture',
  );
  assert.doesNotMatch(gate, /ChaoticaPasswordPlaque/);
  assert.doesNotMatch(passkey, /registerPasskey/);
  assert.doesNotMatch(passkey, /type="email"/);
});

test('retired password and email bootstrap routes stay sealed', async () => {
  const passwordRoute = await readFile(new URL('../app/api/chaotica-auth/password/route.js', import.meta.url), 'utf8');
  const sendRoute = await readFile(new URL('../app/api/chaotica-auth/otp/send/route.js', import.meta.url), 'utf8');
  const verifyRoute = await readFile(new URL('../app/api/chaotica-auth/otp/verify/route.js', import.meta.url), 'utf8');
  const serverAuth = await readFile(new URL('../src/server/chaoticaSupabaseAuth.js', import.meta.url), 'utf8');

  assert.match(passwordRoute, /passkey_only/);
  for (const source of [sendRoute, verifyRoute]) {
    assert.match(source, /passkey_bootstrap_closed/);
    assert.doesNotMatch(source, /sendChaoticaEmailOtp|verifyChaoticaEmailOtp/);
  }
  assert.doesNotMatch(serverAuth, /getChaoticaPasswordSession/);
  assert.match(serverAuth, /export async function establishChaoticaSupabaseSession/);
  assert.match(serverAuth, /await verifySupabaseAccessToken\(cleanText\(accessToken\)\)/);
  assert.doesNotMatch(serverAuth, /await setSessionCookies\(payload\);/);
});

test('the browser passkey session is owner-verified before httpOnly cookies are issued', async () => {
  const passkeyClient = await readFile(new URL('../src/client/chaoticaPasskeyClient.js', import.meta.url), 'utf8');
  const sessionRoute = await readFile(new URL('../app/api/chaotica-auth/passkey/session/route.js', import.meta.url), 'utf8');
  const serverAuth = await readFile(new URL('../src/server/chaoticaSupabaseAuth.js', import.meta.url), 'utf8');
  const middleware = await readFile(new URL('../middleware.js', import.meta.url), 'utf8');
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

  assert.equal(packageJson.dependencies['@supabase/supabase-js'], '2.120.0');
  assert.match(passkeyClient, /persistSession:\s*false/);
  assert.match(passkeyClient, /autoRefreshToken:\s*false/);
  assert.match(passkeyClient, /\/api\/chaotica-auth\/passkey\/session/);
  assert.match(sessionRoute, /establishChaoticaSupabaseSession/);
  assert.match(serverAuth, /TRUSTED_DEVICE_TTL_SECONDS = 60 \* 60 \* 24 \* 365/);
  assert.match(serverAuth, /maxAge: TRUSTED_DEVICE_TTL_SECONDS/);
  assert.match(middleware, /TRUSTED_DEVICE_TTL_SECONDS = 60 \* 60 \* 24 \* 365/);
  assert.match(middleware, /maxAge: TRUSTED_DEVICE_TTL_SECONDS/);
  assert.doesNotMatch(middleware, /CHAOTICA_GATE_PASSWORD|passwordSessionIsValid/);
  assert.match(middleware, /entrance\.searchParams\.set\('opening', 'retry'\)/);
});

test('the long-lived desktop session refreshes before it is cleared', async () => {
  const serverAuth = await readFile(new URL('../src/server/chaoticaSupabaseAuth.js', import.meta.url), 'utf8');
  const sessionRoute = await readFile(new URL('../app/api/chaotica-auth/session/route.js', import.meta.url), 'utf8');

  assert.match(serverAuth, /auth\/v1\/token\?grant_type=refresh_token/);
  assert.match(serverAuth, /body: JSON\.stringify\(\{ refresh_token: cleanRefreshToken \}\)/);
  assert.match(serverAuth, /const refreshToken = cookieStore\.get\(CHAOTICA_REFRESH_COOKIE\)\?\.value/);
  assert.ok(
    serverAuth.indexOf('const refreshed = await refreshChaoticaSupabaseSession(refreshToken)')
      < serverAuth.indexOf('await clearChaoticaAuthCookies();\n    return refreshed;'),
    'a paired Mac must exchange its refresh token before invalid cookies are cleared',
  );
  assert.match(serverAuth, /await setSessionCookies\(refreshedSession\)/);
  assert.match(sessionRoute, /getChaoticaSession/);
});

test('a one-time owner bootstrap can pair the native Touch ID app without leaving a reusable bypass', async () => {
  const bootstrap = await readFile(new URL('../src/server/chaoticaTrustedDeviceBootstrap.js', import.meta.url), 'utf8');
  const route = await readFile(new URL('../app/api/chaotica-auth/trusted-device/native/route.js', import.meta.url), 'utf8');
  const desktop = await readFile(new URL('../desktop/macos/TruthInStyle/Sources/main.swift', import.meta.url), 'utf8');

  assert.match(bootstrap, /createHash\('sha256'\)/);
  assert.match(bootstrap, /used_at=is\.null/);
  assert.match(bootstrap, /expires_at=gt\./);
  assert.match(bootstrap, /auth\/v1\/admin\/generate_link/);
  assert.match(bootstrap, /type: 'magiclink'/);
  assert.match(bootstrap, /establishChaoticaSupabaseSession/);
  assert.match(bootstrap, /Prefer: 'return=representation'/);
  assert.match(bootstrap, /claimedRecords\.length !== 1/);
  assert.match(bootstrap, /used_at: new Date\(\)\.toISOString\(\)/);
  assert.ok(
    bootstrap.indexOf('const established = await establishChaoticaSupabaseSession')
      < bootstrap.indexOf('const claim = await fetch'),
    'the one-time pairing must not be consumed before the owner session is successfully established',
  );
  assert.match(bootstrap, /await clearChaoticaSupabaseCookies\(\)/);
  assert.match(route, /Referrer-Policy', 'no-referrer'/);
  assert.match(route, /export async function POST/);
  assert.match(route, /origin_not_allowed/);
  assert.match(route, /authorization: 'native_touch_id'/);
  assert.doesNotMatch(route, /password|email/i);
  assert.match(desktop, /deviceOwnerAuthenticationWithBiometrics/);
  assert.match(desktop, /window\.ChaoticaNativeDesktop = true/);
  assert.match(desktop, /trusted-device\/native/);
  assert.match(desktop, /deleteBootstrapTokenFromKeychain/);
  assert.match(desktop, /enterFullScreenThenLoadWebContent/);
  assert.match(desktop, /THE TOUCH ID PROMPT CLOSED BEFORE IT FINISHED\. TRY AGAIN\./);
  assert.match(desktop, /touchIDRetryButton\.layer\?\.backgroundColor/);
  assert.match(desktop, /private var pendingDeepLinkURL: URL\?/);
  assert.match(desktop, /private var isEstablishingDesktopSession = false/);
  assert.match(desktop, /--install-pairing-token-file/);
  assert.match(desktop, /SecItemUpdate\(query as CFDictionary, update as CFDictionary\)/);
  assert.match(desktop, /kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly/);
  assert.match(desktop, /FileManager\.default\.removeItem\(at: tokenURL\)/);
  assert.match(desktop, /if hasRevealedWebContent/);
  assert.match(desktop, /if let destination = self\.pendingDeepLinkURL/);
  assert.match(desktop, /self\.deleteBootstrapTokenFromKeychain\(\)[\s\S]*self\.pendingBootstrapToken = nil[\s\S]*self\.revealWebContentWhenOpeningSceneIsReady\(requestID: requestID\)/);
  assert.match(desktop, /let token = self\.readBootstrapTokenFromKeychain\(\)[\s\S]*self\.establishTrustedDesktopSession\(using: token, requestID: requestID\)/);
  assert.match(desktop, /return fetch\('\/api\/chaotica-auth\/trusted-device\/native'/);
  assert.match(desktop, /return response\.ok \? 'paired' : `rejected:/);
  assert.match(desktop, /guard let outcome = value as\? String, outcome == "paired" else \{[\s\S]*self\.deleteBootstrapTokenFromKeychain\(\)[\s\S]*self\.pendingBootstrapToken = nil/);
  assert.match(desktop, /return fetch\('\/api\/chaotica-auth\/session'/);
  assert.match(desktop, /if outcome == "authorized"/);
  assert.match(desktop, /guard hasPassedTouchID, gateRequestID == nil, !hasRevealedWebContent/);
  assert.match(desktop, /chaotica-native-session-verified/);
  assert.match(desktop, /CHAOTICA TOOK TOO LONG TO CONNECT\. TRY AGAIN\./);
  assert.doesNotMatch(desktop, /let payload = value as\? \[String: Any\]/);
  assert.doesNotMatch(desktop, /didFinish navigation:[\s\S]{0,160}if let token = pendingBootstrapToken/);
  assert.doesNotMatch(desktop, /guard !isAuthenticatingWithTouchID, webView\.url == nil/);
  assert.doesNotMatch(desktop, /COPY SAFARI LINK/);
});
