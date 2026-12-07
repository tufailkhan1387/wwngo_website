import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { usePendingAvatarCount } from '../context/PendingAvatarCountContext';
import {
  ApiError,
  approveUserAvatar,
  listAvatarRequests,
  rejectUserAvatar,
} from '../lib/api';
import { formatDate, formatLabel } from '../lib/format';
import { resolveMediaUrl } from '../lib/media';

const PAGE_SIZE = 25;

function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function requestDateValue(row) {
  return row?.pending_avatar_submitted_at || row?.updated_at || null;
}

function PhotoThumb({ url, name, size = 'sm' }) {
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  const box =
    size === 'lg'
      ? 'h-44 w-full max-w-[220px] rounded-xl text-3xl'
      : 'h-12 w-12 rounded-lg text-sm';

  if (!url) {
    return (
      <div
        className={`flex items-center justify-center bg-slate-100 font-semibold text-muted ring-1 ring-line ${box}`}
      >
        {initial}
      </div>
    );
  }

  return (
    <img
      src={url}
      alt=""
      className={`object-cover ring-1 ring-line ${box}`}
    />
  );
}

function StatusBadge({ status }) {
  const normalized = String(status || 'pending').toLowerCase();
  const styles = {
    pending:
      'bg-amber-50 text-warning ring-1 ring-inset ring-amber-600/15',
    approved:
      'bg-emerald-50 text-success ring-1 ring-inset ring-emerald-600/15',
    rejected: 'bg-red-50 text-danger ring-1 ring-inset ring-red-600/15',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize ${
        styles[normalized] || styles.pending
      }`}
    >
      {normalized === 'pending' ? <ClockIcon className="h-3 w-3" /> : null}
      {formatLabel(normalized)}
    </span>
  );
}

function buildPageItems(current, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const items = new Set([1, totalPages, current, current - 1, current + 1]);
  if (current <= 3) {
    items.add(2);
    items.add(3);
    items.add(4);
  }
  if (current >= totalPages - 2) {
    items.add(totalPages - 1);
    items.add(totalPages - 2);
    items.add(totalPages - 3);
  }
  const sorted = [...items].filter((n) => n >= 1 && n <= totalPages).sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) out.push('…');
    out.push(sorted[i]);
  }
  return out;
}

export default function ProfilePhotoRequestsPage() {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const { setPendingCount, bumpPendingCount } = usePendingAvatarCount();

  const [tab, setTab] = useState('pending');
  const [requests, setRequests] = useState([]);
  const [total, setTotal] = useState(0);
  const [pendingTotal, setPendingTotal] = useState(0);
  const [allTotal, setAllTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [sort, setSort] = useState('newest');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionId, setActionId] = useState(null);
  const [toast, setToast] = useState('');
  const [viewRow, setViewRow] = useState(null);
  const [deleteRow, setDeleteRow] = useState(null);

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

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setPage(1);
  }, [tab, debouncedQuery, sort]);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await listAvatarRequests({
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
        status: tab === 'all' ? 'all' : 'pending',
        q: debouncedQuery,
        sort,
      });
      const rows = Array.isArray(data?.requests) ? data.requests : [];
      setRequests(rows);
      const nextTotal = Number(data?.total);
      setTotal(Number.isFinite(nextTotal) ? nextTotal : rows.length);
      const nextPending = Number(data?.pendingTotal);
      const nextAll = Number(data?.allTotal);
      if (Number.isFinite(nextPending)) {
        setPendingTotal(nextPending);
        setPendingCount(nextPending);
      }
      if (Number.isFinite(nextAll)) setAllTotal(nextAll);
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
  }, [
    page,
    tab,
    debouncedQuery,
    sort,
    handleAuthFailure,
    setPendingCount,
  ]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), 2800);
    return () => clearTimeout(timer);
  }, [toast]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageItems = useMemo(
    () => buildPageItems(page, totalPages),
    [page, totalPages],
  );

  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, total);

  async function reviewRequest(userId, action) {
    setActionId(userId);
    setToast('');
    try {
      if (action === 'approve') {
        await approveUserAvatar(userId);
        setToast('Profile photo approved.');
      } else {
        await rejectUserAvatar(userId);
        setToast(
          action === 'delete'
            ? 'Profile photo request deleted.'
            : 'Profile photo rejected.',
        );
      }
      bumpPendingCount(-1);
      setViewRow(null);
      setDeleteRow(null);
      await loadRequests();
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
        <div className="flex flex-col gap-4 border-b border-line px-4 py-4 sm:px-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex flex-wrap items-end gap-5">
              <TabButton
                active={tab === 'pending'}
                label="Pending Requests"
                count={pendingTotal}
                onClick={() => setTab('pending')}
              />
              <TabButton
                active={tab === 'all'}
                label="All Requests"
                count={allTotal}
                muted
                onClick={() => setTab('all')}
              />
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative min-w-[240px] flex-1">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by user name or email…"
                  className="w-full rounded-lg border border-line bg-white py-2 pr-3 pl-9 text-sm outline-none transition placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand/15"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-muted">
                <span className="whitespace-nowrap">Sort By:</span>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  className="rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                </select>
              </label>
              <button
                type="button"
                onClick={loadRequests}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-xs font-semibold text-ink transition hover:bg-canvas"
              >
                Refresh
              </button>
            </div>
          </div>
        </div>

        {error ? (
          <div className="m-4 rounded-lg border border-danger/20 bg-red-50 px-4 py-3 text-sm text-danger sm:m-5">
            {error}
          </div>
        ) : null}

        {loading ? (
          <div className="p-12 text-center text-sm text-muted">Loading requests…</div>
        ) : requests.length === 0 ? (
          <div className="p-12 text-center text-sm text-muted">
            {tab === 'pending'
              ? 'No pending profile photo requests.'
              : 'No profile photo requests found.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-brand-soft/60 text-[11px] font-semibold tracking-wide text-brand uppercase">
                  <th className="px-4 py-3 sm:px-5">#</th>
                  <th className="px-4 py-3 sm:px-5">User</th>
                  <th className="px-4 py-3 sm:px-5">Current Photo</th>
                  <th className="px-4 py-3 sm:px-5">Requested Photo</th>
                  <th className="px-4 py-3 sm:px-5">
                    <span className="inline-flex items-center gap-1">
                      Request Date
                      <SortIcon className="h-3 w-3" />
                    </span>
                  </th>
                  <th className="px-4 py-3 sm:px-5">Status</th>
                  <th className="px-4 py-3 text-right sm:px-5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {requests.map((row, index) => {
                  const currentUrl = resolveMediaUrl(row.avatar_url);
                  const requestedUrl = resolveMediaUrl(row.pending_avatar_url);
                  const submittedAt = requestDateValue(row);
                  const busy = actionId === row.id;
                  const canReview =
                    row.avatar_review_status === 'pending' &&
                    Boolean(row.pending_avatar_url);
                  const rowNumber = (page - 1) * PAGE_SIZE + index + 1;

                  return (
                    <tr key={row.id} className="align-middle hover:bg-slate-50/70">
                      <td className="px-4 py-4 text-muted sm:px-5">{rowNumber}</td>
                      <td className="px-4 py-4 sm:px-5">
                        <div className="flex min-w-[200px] items-center gap-3">
                          <PhotoThumb url={currentUrl || requestedUrl} name={row.name} />
                          <div className="min-w-0">
                            <Link
                              to={`/admin/users/${row.id}`}
                              className="block truncate font-semibold text-ink hover:text-brand hover:underline"
                            >
                              {row.name || 'Unnamed'}
                            </Link>
                            <div className="truncate text-xs text-muted">
                              {row.email || '—'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-4 sm:px-5">
                        <PhotoThumb url={currentUrl} name={row.name} />
                      </td>
                      <td className="px-4 py-4 sm:px-5">
                        {requestedUrl ? (
                          <PhotoThumb url={requestedUrl} name={row.name} />
                        ) : (
                          <span className="text-xs text-muted">—</span>
                        )}
                      </td>
                      <td className="px-4 py-4 sm:px-5">
                        <div className="text-sm text-ink">{formatDate(submittedAt)}</div>
                        <div className="text-xs text-muted">{formatTime(submittedAt)}</div>
                      </td>
                      <td className="px-4 py-4 sm:px-5">
                        <StatusBadge status={row.avatar_review_status} />
                      </td>
                      <td className="px-4 py-4 sm:px-5">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setViewRow(row)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-brand/20 bg-brand-soft px-2.5 py-1.5 text-xs font-semibold text-brand transition hover:bg-brand/15 disabled:opacity-50"
                          >
                            <EyeIcon className="h-3.5 w-3.5" />
                            View
                          </button>
                          {canReview ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setDeleteRow(row)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-danger transition hover:bg-red-100 disabled:opacity-50"
                              aria-label="Delete request"
                            >
                              <TrashIcon className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-col gap-3 border-t border-line px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="text-xs text-muted">
            Showing {rangeStart} to {rangeEnd} of {total} results
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <PagerButton
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              ariaLabel="Previous page"
            >
              ‹
            </PagerButton>
            {pageItems.map((item, idx) =>
              item === '…' ? (
                <span key={`ellipsis-${idx}`} className="px-1 text-xs text-muted">
                  …
                </span>
              ) : (
                <PagerButton
                  key={item}
                  active={item === page}
                  disabled={loading}
                  onClick={() => setPage(item)}
                >
                  {item}
                </PagerButton>
              ),
            )}
            <PagerButton
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              ariaLabel="Next page"
            >
              ›
            </PagerButton>
          </div>
        </div>
      </section>

      {viewRow ? (
        <ViewRequestModal
          row={viewRow}
          busy={actionId === viewRow.id}
          onClose={() => setViewRow(null)}
          onApprove={() => reviewRequest(viewRow.id, 'approve')}
          onReject={() => reviewRequest(viewRow.id, 'reject')}
        />
      ) : null}

      {deleteRow ? (
        <DeleteConfirmModal
          busy={actionId === deleteRow.id}
          onClose={() => setDeleteRow(null)}
          onConfirm={() => reviewRequest(deleteRow.id, 'delete')}
        />
      ) : null}

      {toast ? (
        <div className="fixed right-5 bottom-5 z-50 rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white shadow-xl">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

function TabButton({ active, label, count, muted = false, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        'inline-flex items-center gap-2 border-b-2 pb-2 text-sm font-semibold transition',
        active
          ? 'border-brand text-brand'
          : 'border-transparent text-muted hover:text-ink',
      ].join(' ')}
    >
      {label}
      <span
        className={[
          'inline-flex min-w-[1.5rem] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold',
          active
            ? 'bg-brand text-white'
            : muted
              ? 'bg-slate-100 text-muted'
              : 'bg-slate-100 text-ink',
        ].join(' ')}
      >
        {count > 999 ? '999+' : count}
      </span>
    </button>
  );
}

function PagerButton({ children, active, disabled, onClick, ariaLabel }) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
      className={[
        'inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-xs font-semibold transition',
        active
          ? 'bg-brand text-white shadow-sm shadow-brand/25'
          : 'border border-line bg-white text-ink hover:bg-canvas',
        disabled ? 'cursor-not-allowed opacity-50' : '',
      ].join(' ')}
    >
      {children}
    </button>
  );
}

function ViewRequestModal({ row, busy, onClose, onApprove, onReject }) {
  const currentUrl = resolveMediaUrl(row.avatar_url);
  const requestedUrl = resolveMediaUrl(row.pending_avatar_url);
  const submittedAt = requestDateValue(row);
  const canReview =
    row.avatar_review_status === 'pending' && Boolean(row.pending_avatar_url);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-line bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h3 className="text-base font-semibold text-ink">
            Profile Photo Request Details
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
            aria-label="Close"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 px-5 py-5">
          <div className="flex flex-wrap items-start gap-3">
            <PhotoThumb url={currentUrl || requestedUrl} name={row.name} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-ink">
                {row.name || 'Unnamed'}
              </div>
              <div className="truncate text-xs text-muted">{row.email || '—'}</div>
              <div className="mt-1 text-xs text-muted">
                {formatDate(submittedAt)}
                {formatTime(submittedAt) ? ` · ${formatTime(submittedAt)}` : ''}
              </div>
            </div>
            <StatusBadge status={row.avatar_review_status} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="mb-2 text-xs font-semibold text-muted">Current Photo</div>
              <PhotoThumb url={currentUrl} name={row.name} size="lg" />
            </div>
            <div className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="mb-2 text-xs font-semibold text-muted">Requested Photo</div>
              {requestedUrl ? (
                <PhotoThumb url={requestedUrl} name={row.name} size="lg" />
              ) : (
                <div className="flex h-44 max-w-[220px] items-center justify-center rounded-xl bg-slate-100 text-sm text-muted ring-1 ring-line">
                  No longer available
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-line bg-white px-3.5 py-2 text-sm font-semibold text-ink hover:bg-canvas"
          >
            Cancel
          </button>
          {canReview ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={onApprove}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-sm font-semibold text-white shadow-sm shadow-brand/25 hover:bg-brand/90 disabled:opacity-50"
              >
                <CheckIcon className="h-4 w-4" />
                {busy ? 'Working…' : 'Approve'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onReject}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm font-semibold text-danger hover:bg-red-100 disabled:opacity-50"
              >
                <CloseIcon className="h-4 w-4" />
                Reject
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function DeleteConfirmModal({ busy, onClose, onConfirm }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-6 text-center shadow-2xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-50 text-danger">
          <TrashIcon className="h-6 w-6" />
        </div>
        <h3 className="mt-4 text-lg font-semibold text-ink">Delete Request?</h3>
        <p className="mt-2 text-sm text-muted">
          Are you sure you want to delete this profile photo request? This action
          cannot be undone.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-canvas"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="rounded-lg bg-danger px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            {busy ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}

function SearchIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="m16 16 3.5 3.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function SortIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M8 9 12 5l4 4M8 15l4 4 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function EyeIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M2.5 12S6 6.5 12 6.5 21.5 12 21.5 12 18 17.5 12 17.5 2.5 12 2.5 12Z"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <circle cx="12" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function TrashIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4.5 7h15M9.5 7V5.5A1.5 1.5 0 0 1 11 4h2a1.5 1.5 0 0 1 1.5 1.5V7M6.5 7l.8 11.2A1.5 1.5 0 0 0 8.8 19.5h6.4a1.5 1.5 0 0 0 1.5-1.3L17.5 7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ClockIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 8v4.5L15 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CloseIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m7 7 10 10M17 7 7 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CheckIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m5.5 12.5 4 4 9-9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
