import { NextResponse } from 'next/server';
import { consumeTrustedDeviceBootstrap } from '../../../../../src/server/chaoticaTrustedDeviceBootstrap';

export async function GET(request, { params }) {
  const { token } = await params;
  const result = await consumeTrustedDeviceBootstrap(token);
  const destination = new URL(result.ok ? '/' : '/?trusted-device=failed', request.url);
  const response = NextResponse.redirect(destination, { status: 303 });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
