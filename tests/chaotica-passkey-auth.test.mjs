import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('CHAOTICA switches from one-time password bootstrap to passkey-only entry', async () => {
  const gate = await readFile(new URL('../components/opening/ChaoticaOpeningGate.jsx', import.meta.url), 'utf8');
  const passkey = await readFile(new URL('../components/opening/ChaoticaPasskeyPlaque.jsx', import.meta.url), 'utf8');

  assert.match(gate, /payload\.passwordGateConfigured \? 'passkey-enroll' : 'oath'/);
  assert.match(gate, /payload\.passwordGateConfigured \? 'password' : 'passkey'/);
  assert.match(gate, /<ChaoticaPasskeyPlaque/);
  assert.match(passkey, /supabase\.auth\.registerPasskey\(\)/);
  assert.match(passkey, /supabase\.auth\.signInWithPasskey\(\)/);
  assert.match(passkey, /PASSKEY CREATED\. USE TOUCH ID ONCE MORE TO PROVE IT\./);
  assert.doesNotMatch(passkey, /type="email"/);
});

test('one-time email enrollment is sealed behind the retiring password session', async () => {
  const sendRoute = await readFile(new URL('../app/api/chaotica-auth/otp/send/route.js', import.meta.url), 'utf8');
  const verifyRoute = await readFile(new URL('../app/api/chaotica-auth/otp/verify/route.js', import.meta.url), 'utf8');
  const serverAuth = await readFile(new URL('../src/server/chaoticaSupabaseAuth.js', import.meta.url), 'utf8');

  for (const source of [sendRoute, verifyRoute]) {
    assert.match(source, /getChaoticaPasswordSession\(\)/);
    assert.match(source, /passkey_bootstrap_closed/);
    assert.match(source, /password_authorization_required/);
  }
  assert.match(serverAuth, /export async function establishChaoticaSupabaseSession/);
  assert.match(serverAuth, /await verifySupabaseAccessToken\(cleanText\(accessToken\)\)/);
  assert.doesNotMatch(serverAuth, /await setSessionCookies\(payload\);/);
});

test('the browser passkey session is owner-verified before httpOnly cookies are issued', async () => {
  const passkeyClient = await readFile(new URL('../src/client/chaoticaPasskeyClient.js', import.meta.url), 'utf8');
  const sessionRoute = await readFile(new URL('../app/api/chaotica-auth/passkey/session/route.js', import.meta.url), 'utf8');
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

  assert.equal(packageJson.dependencies['@supabase/supabase-js'], '2.120.0');
  assert.match(passkeyClient, /persistSession:\s*false/);
  assert.match(passkeyClient, /autoRefreshToken:\s*false/);
  assert.match(passkeyClient, /\/api\/chaotica-auth\/passkey\/session/);
  assert.match(sessionRoute, /establishChaoticaSupabaseSession/);
});
