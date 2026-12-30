import { NextResponse } from 'next/server';
import { getBackendUrl } from '@/lib/backend-url';

export const dynamic = 'force-dynamic';

/** The backend saves screenshot links as /api/v1/payments/screenshots/<file>, so serve that path here too. */
export async function GET(_request: Request, { params }: { params: { filename: string } }) {
  try {
    const backendUrl = await getBackendUrl();
    const res = await fetch(`${backendUrl}/payments/screenshots/${encodeURIComponent(params.filename)}`, {
      cache: 'no-store',
    });
    if (!res.ok) return NextResponse.json({ error: 'Screenshot not found' }, { status: res.status });
    return new NextResponse(res.body, {
      headers: { 'Content-Type': res.headers.get('content-type') || 'application/octet-stream' },
    });
  } catch (error) {
    console.error('Failed to load payment screenshot:', error);
    return NextResponse.json({ error: 'Failed to load screenshot' }, { status: 500 });
  }
}
