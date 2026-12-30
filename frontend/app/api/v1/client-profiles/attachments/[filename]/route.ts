import { NextResponse } from 'next/server';
import { getBackendUrl } from '@/lib/backend-url';

export const dynamic = 'force-dynamic';

const PASS = [
  'content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition',
  'x-content-type-options', 'content-security-policy',
];

/** Streams the file and passes on Range requests, which browsers need to play and seek video. */
export async function GET(request: Request, { params }: { params: { filename: string } }) {
  try {
    const range = request.headers.get('range');
    const res = await fetch(
      `${await getBackendUrl()}/client-profiles/attachments/${encodeURIComponent(params.filename)}`,
      { cache: 'no-store', headers: range ? { Range: range } : {} }
    );
    if (!res.ok) return NextResponse.json({ error: 'Attachment not found' }, { status: res.status });

    const headers = new Headers();
    PASS.forEach((name) => {
      const value = res.headers.get(name);
      if (value) headers.set(name, value);
    });
    return new NextResponse(res.body, { status: res.status, headers });
  } catch (error) {
    console.error('Failed to proxy attachment GET:', error);
    return NextResponse.json({ error: 'Failed to fetch attachment' }, { status: 500 });
  }
}
