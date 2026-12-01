import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({ configured: false, authentication: 'passkey_only' }, { status: 410 });
}

export async function POST() {
  return NextResponse.json({ authorized: false, error: 'passkey_only' }, { status: 410 });
}
