/**
 * Resolve a media path from the API (e.g. `/uploads/avatars/...`) to an
 * absolute URL the browser can load.
 *
 * Live API is under a path prefix (`https://wwngo.com/backend/api/v1`), and
 * static uploads are served from that same prefix (`.../backend/uploads/...`),
 * not from the site origin root. Using only `URL(...).origin` drops `/backend`
 * and breaks admin/profile photo previews.
 */
export function resolveMediaUrl(url) {
  if (!url) return null;
  const raw = String(url).trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;

  const path = raw.startsWith('/') ? raw : `/${raw}`;
  const apiBase = import.meta.env.VITE_API_URL || '/api/v1';

  try {
    const apiUrl = new URL(apiBase, window.location.origin);
    let root = apiUrl.pathname.replace(/\/+$/, '');
    if (root.endsWith('/api/v1')) {
      root = root.slice(0, -'/api/v1'.length);
    }
    return `${apiUrl.origin}${root}${path}`;
  } catch {
    return path;
  }
}
