import { NextResponse } from 'next/server';
import { getAccessToken, getAuthenticatedUser } from '@/lib/auth-server';
import { getBackendUrl } from '@/lib/backend-url';

export const dynamic = 'force-dynamic';

async function proxy(request: Request, { params }: { params: { path: string[] } }) {
  try {
    if (!getAuthenticatedUser(request.headers)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const path = params.path.map(encodeURIComponent).join('/');
    const res = await fetch(`${await getBackendUrl()}/whatsapp/${path}`, {
      method: request.method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAccessToken(request.headers)}` },
      body: request.method === 'GET' ? undefined : await request.text(),
      cache: 'no-store',
    });
    // Photos, voice messages and files pass straight through.
    if (res.ok && params.path[0] === 'media') {
      const headers = new Headers();
      ['content-type', 'content-disposition', 'x-content-type-options', 'cache-control'].forEach((name) => {
        const value = res.headers.get(name);
        if (value) headers.set(name, value);
      });
      return new NextResponse(res.body, { headers });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return NextResponse.json({ error: data.message || 'WhatsApp request failed' }, { status: res.status });
    return NextResponse.json(data.data ?? {});
  } catch (error) {
    console.error('WhatsApp proxy failed:', error);
    return NextResponse.json({ error: 'The server did not respond' }, { status: 502 });
  }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
