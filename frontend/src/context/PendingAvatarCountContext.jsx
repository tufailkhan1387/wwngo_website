import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { listAvatarRequests } from '../lib/api';

const PendingAvatarCountContext = createContext(null);

const POLL_MS = 45_000;

export function PendingAvatarCountProvider({ children }) {
  const [pendingCount, setPendingCount] = useState(0);

  const refreshPendingCount = useCallback(async () => {
    try {
      const data = await listAvatarRequests({
        limit: 1,
        offset: 0,
        status: 'pending',
      });
      const total = Number(
        data?.pendingTotal != null ? data.pendingTotal : data?.total,
      );
      if (Number.isFinite(total)) {
        setPendingCount(Math.max(0, total));
        return total;
      }
      const fallback = Array.isArray(data?.requests) ? data.requests.length : 0;
      setPendingCount(fallback);
      return fallback;
    } catch {
      return null;
    }
  }, []);

  const setPendingCountSafe = useCallback((value) => {
    setPendingCount(Math.max(0, Number(value) || 0));
  }, []);

  const bumpPendingCount = useCallback((delta = -1) => {
    setPendingCount((current) => Math.max(0, current + delta));
  }, []);

  useEffect(() => {
    refreshPendingCount();
    const timer = setInterval(refreshPendingCount, POLL_MS);
    const onFocus = () => {
      refreshPendingCount();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshPendingCount]);

  const value = useMemo(
    () => ({
      pendingCount,
      refreshPendingCount,
      setPendingCount: setPendingCountSafe,
      bumpPendingCount,
    }),
    [
      pendingCount,
      refreshPendingCount,
      setPendingCountSafe,
      bumpPendingCount,
    ],
  );

  return (
    <PendingAvatarCountContext.Provider value={value}>
      {children}
    </PendingAvatarCountContext.Provider>
  );
}

export function usePendingAvatarCount() {
  const ctx = useContext(PendingAvatarCountContext);
  if (!ctx) {
    throw new Error(
      'usePendingAvatarCount must be used within PendingAvatarCountProvider',
    );
  }
  return ctx;
}
