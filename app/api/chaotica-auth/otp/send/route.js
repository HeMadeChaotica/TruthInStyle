import { NextResponse } from 'next/server';
import { getSupabaseAuthConfig, sendChaoticaEmailOtp } from '../../../../../src/server/chaoticaSupabaseAuth';
import { getChaoticaPasswordSession } from '../../../../../src/server/chaoticaPasswordGate';

export async function POST(request) {
  const passwordSession = await getChaoticaPasswordSession();
  if (!passwordSession.configured) {
    return NextResponse.json({ error: 'passkey_bootstrap_closed' }, { status: 410 });
  }
  if (!passwordSession.ok) {
    return NextResponse.json({ error: 'password_authorization_required' }, { status: 401 });
  }

  await request.json().catch(() => ({}));
  const result = await sendChaoticaEmailOtp(getSupabaseAuthConfig().ownerEmail);
  if (!result.ok) {
    return NextResponse.json({
      error: result.error,
      error_code: result.error_code,
      error_description: result.error_description,
      message: result.message,
      configured: result.configured !== false,
    }, { status: result.status || 400 });
  }
  return NextResponse.json({ sent: true });
}
