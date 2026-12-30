import { authFetch, getStoredToken, refreshToken } from './auth-fetch';
import { DEFAULT_HOSTED_BACKEND, formatBackendUrl } from './backend-url';

/** Vercel refuses requests over 4.5 MB, so larger files go straight to the backend. */
const THROUGH_SITE_LIMIT = 4 * 1024 * 1024;

const expired = (token: string) => {
  try {
    const { exp } = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return exp * 1000 < Date.now() + 60_000;
  } catch {
    return true;
  }
};

/** Uploads one file and returns its address. A client on the onboarding page passes the token of their link. */
export async function uploadAttachment(file: File, clientToken?: string): Promise<string> {
  const body = new FormData();
  body.append('attachment', file);

  let res: Response;
  if (process.env.NODE_ENV !== 'production' || file.size <= THROUGH_SITE_LIMIT) {
    res = clientToken
      ? await fetch('/api/public/upload-attachment', { method: 'POST', headers: { Authorization: `Bearer ${clientToken}` }, body })
      : await authFetch('/api/client-profiles/upload-attachment', { method: 'POST', body });
  } else {
    let token = clientToken || getStoredToken();
    // Checked first, so a long upload is not turned away at the end.
    if (!clientToken && (!token || expired(token))) token = await refreshToken();
    if (!token) throw new Error('Log in again, then upload it.');
    const path = clientToken ? 'public/upload-attachment' : 'upload-attachment';
    try {
      res = await fetch(`${formatBackendUrl(DEFAULT_HOSTED_BACKEND)}/client-profiles/${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body,
      });
    } catch {
      throw new Error('The connection to the server failed. Try again, or paste a link instead.');
    }
  }

  const data = await res.json().catch(() => ({}));
  const url = data.url || data.data?.url;
  if (res.ok && url) return url;
  if (res.status === 413) throw new Error(data.message || data.error || 'The file is too large. Paste a link instead.');
  throw new Error(data.error || data.message || 'The server did not accept it');
}
