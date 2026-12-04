import { NextResponse } from 'next/server';
import { consumeTrustedDeviceBootstrap } from '../../../../../src/server/chaoticaTrustedDeviceBootstrap';

export async function POST(request) {
  const requestUrl = new URL(request.url);
  const origin = request.headers.get('origin');
  if (origin && origin !== requestUrl.origin) {
    return NextResponse.json({ authorized: false, error: 'origin_not_allowed' }, { status: 403 });
  }

  const payload = await request.json().catch(() => null);
  const token = String(payload?.token || '').trim();
  if (!token || token.length > 512) {
    return NextResponse.json({ authorized: false, error: 'trusted_device_pairing_invalid' }, { status: 400 });
  }

  const result = await consumeTrustedDeviceBootstrap(token);
  const response = NextResponse.json(
    result.ok
      ? { authorized: true, authorization: 'native_touch_id' }
      : { authorized: false, error: result.error },
    { status: result.status },
  );
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
