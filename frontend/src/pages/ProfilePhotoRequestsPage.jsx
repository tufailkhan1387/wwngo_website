import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  ApiError,
  approveUserAvatar,
  listAvatarRequests,
  rejectUserAvatar,
} from '../lib/api';
import { formatDateTime, formatLabel } from '../lib/format';

function resolveMediaUrl(url) {
  if (!url) return null;
  const raw = String(url).trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  const apiBase = import.meta.env.VITE_API_URL || '/api/v1';
  try {
    const origin = new URL(apiBase, window.location.origin).origin;
    return `${origin}${raw.startsWith('/') ? raw : `/${raw}`}`;
  } catch {
    return raw;
  }
}

function PhotoCompare({ url, name, label }) {
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  return (
    <div className="min-w-0 flex-1 space-y-2">
      <div className="text-xs font-medium text-muted">{label}</div>
      {url ? (
        <img
          src={url}
          alt=""
          className="aspect-square w-full max-w-[160px] rounded-xl object-cover ring-1 ring-line"
        />
      ) : (
        <div className="flex aspect-square w-full max-w-[160px] items-center justify-center rounded-xl bg-slate-100 text-2xl font-semibold text-muted ring-1 ring-line">
          {initial}
        </div>
      )}
    </div>
  );
}

export default function ProfilePhotoRequestsPage() {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [actionId, setActionId] = useState(null);
  const [toast, setToast] = useState('');

  const handleAuthFailure = useCallback(
    (err) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        logout();
        navigate('/admin/login', { replace: true });
        return true;
      }
      return false;
    },
    [logout, navigate],
  );

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await listAvatarRequests({ limit: 100, offset: 0 });
      setRequests(Array.isArray(data?.requests) ? data.requests : []);
    } catch (err) {
      if (handleAuthFailure(err)) return;
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to load profile photo requests.',
      );
    } finally {
      setLoading(false);
    }
  }, [handleAuthFailure]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), 2800);
    return () => clearTimeout(timer);
  }, [toast]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return requests;
    return requests.filter((row) =>
      [row.name, row.email, row.role, row.phone]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle)),
    );
  }, [requests, query]);

  async function reviewRequest(userId, action) {
    setActionId(userId);
    setToast('');
    try {
      if (action === 'approve') {
        await approveUserAvatar(userId);
        setToast('Profile photo approved.');
      } else {
        await rejectUserAvatar(userId);
        setToast('Profile photo rejected.');
      }
      setRequests((current) => current.filter((row) => row.id !== userId));
    } catch (err) {
      if (handleAuthFailure(err)) return;
      setToast(err instanceof ApiError ? err.message : 'Action failed');
    } finally {
      setActionId(null);
    }
  }

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col gap-3 border-b border-line px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-ink">Profile Photo Requests</h2>
              <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-warning ring-1 ring-inset ring-amber-600/15">
                Pending: {filtered.length}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted">
              Review pending profile photo changes before they go live.
              {query.trim() ? ` · filtered from ${requests.length}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={loadRequests}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-xs font-semibold text-ink transition hover:bg-canvas"
          >
            Refresh
          </button>
        </div>

        <div className="border-b border-line bg-slate-50/70 px-4 py-3 sm:px-5">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, email, role…"
            className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none transition placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand/15"
          />
        </div>

        {error ? (
          <div className="m-4 rounded-lg border border-danger/20 bg-red-50 px-4 py-3 text-sm text-danger sm:m-5">
            {error}
          </div>
        ) : null}

        {loading ? (
          <div className="p-12 text-center text-sm text-muted">Loading requests…</div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center text-sm text-muted">
            No pending profile photo requests.
          </div>
        ) : (
          <div className="divide-y divide-line">
            {filtered.map((row) => {
              const currentUrl = resolveMediaUrl(row.avatar_url);
              const pendingUrl = resolveMediaUrl(row.pending_avatar_url);
              const busy = actionId === row.id;
              return (
                <article key={row.id} className="px-4 py-5 sm:px-5">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/admin/users/${row.id}`}
                          className="truncate text-sm font-semibold text-ink hover:text-brand hover:underline"
                        >
                          {row.name || 'Unnamed'}
                        </Link>
                        <span className="inline-flex rounded-md bg-slate-50 px-2 py-0.5 text-[11px] font-medium capitalize text-slate-700 ring-1 ring-inset ring-slate-200">
                          {formatLabel(row.role) || '—'}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-muted">
                        {row.email}
                        {row.pending_avatar_submitted_at
                          ? ` · Submitted ${formatDateTime(row.pending_avatar_submitted_at)}`
                          : ''}
                      </div>
                    </div>
                    <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-warning ring-1 ring-inset ring-amber-600/15">
                      Pending
                    </span>
                  </div>

                  <div className="flex max-w-md gap-4">
                    <PhotoCompare
                      url={currentUrl}
                      name={row.name}
                      label="Current Photo"
                    />
                    <PhotoCompare
                      url={pendingUrl}
                      name={row.name}
                      label="New Requested Photo"
                    />
                  </div>

                  <div className="mt-4 flex max-w-md gap-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => reviewRequest(row.id, 'approve')}
                      className="flex-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      {busy ? 'Working…' : 'Approve'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => reviewRequest(row.id, 'reject')}
                      className="flex-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm font-semibold text-danger hover:bg-red-100 disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {toast ? (
        <div className="fixed right-5 bottom-5 z-50 rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white shadow-xl">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
