import { NextResponse } from 'next/server';
import { establishChaoticaSupabaseSession } from '../../../../../src/server/chaoticaSupabaseAuth';

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const result = await establishChaoticaSupabaseSession({
    accessToken: body?.accessToken,
    refreshToken: body?.refreshToken,
    expiresIn: body?.expiresIn,
  });

  if (!result.ok) {
    return NextResponse.json({
      authorized: false,
      configured: result.configured !== false,
      error: result.error,
      error_description: result.error_description,
    }, { status: result.status || 401 });
  }

  return NextResponse.json({ authorized: true, authorization: 'passkey' });
}
