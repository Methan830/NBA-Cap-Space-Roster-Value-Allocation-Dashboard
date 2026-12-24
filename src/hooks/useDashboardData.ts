import { useState, useEffect, useCallback, useRef } from 'react';
import { DashboardData } from '../types/nba';

export type RefreshFeedback = {
  tone: 'neutral' | 'success' | 'error';
  message: string;
} | null;

interface UseDashboardDataResult {
  data: DashboardData | null;
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
  refreshFeedback: RefreshFeedback;
  retry: () => void;
  refresh: () => Promise<void>;
}

export function useDashboardData(): UseDashboardDataResult {
  const [data, setData] = useState<DashboardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshFeedback, setRefreshFeedback] = useState<RefreshFeedback>(null);
  const [attempt, setAttempt] = useState(0);
  const dataRef = useRef<DashboardData | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const setTransientFeedback = useCallback((next: RefreshFeedback) => {
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    setRefreshFeedback(next);
    if (next && next.tone !== 'error') {
      feedbackTimerRef.current = window.setTimeout(() => {
        setRefreshFeedback(null);
      }, 4000);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const fetchDataset = useCallback(async (signal?: AbortSignal, bustCache = false): Promise<DashboardData> => {
    // Relative path ensures compatibility with GitHub Pages repository subpaths.
    const url = bustCache ? `./data/dashboard.json?t=${Date.now()}` : './data/dashboard.json';
    const response = await fetch(url, {
      signal,
      cache: 'no-store'
    });

    if (!response.ok) {
      throw new Error(`Failed to load ./data/dashboard.json (HTTP ${response.status}).`);
    }

    const payload = (await response.json()) as DashboardData;
    if (!payload?.teams?.length || !payload?.cbaRulesBySeason) {
      throw new Error('Exported dashboard dataset is missing required SQLite tables.');
    }

    return payload;
  }, []);

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  const refresh = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setRefreshFeedback(null);

    try {
      const previousGeneratedAt = dataRef.current?.meta.generatedAt;
      const payload = await fetchDataset(undefined, true);
      setData(payload);
      setError(null);

      if (previousGeneratedAt && payload.meta.generatedAt !== previousGeneratedAt) {
        setTransientFeedback({ tone: 'success', message: 'Updated to latest deployed snapshot' });
      } else {
        setTransientFeedback({ tone: 'neutral', message: 'Already viewing latest snapshot' });
      }
    } catch (err) {
      // Preserve currently displayed tables on failed manual refresh.
      setTransientFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Unable to refresh dataset.'
      });
    } finally {
      setIsRefreshing(false);
    }
  }, [fetchDataset, isRefreshing, setTransientFeedback]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    async function load() {
      setIsLoading(true);
      setError(null);

      try {
        const payload = await fetchDataset(controller.signal, false);
        if (!cancelled) {
          setData(payload);
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to load dashboard dataset.');
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    load();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [attempt, fetchDataset]);

  return { data, isLoading, isRefreshing, error, refreshFeedback, retry, refresh };
}
