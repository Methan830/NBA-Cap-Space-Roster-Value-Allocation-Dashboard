import { useState, useEffect, useCallback } from 'react';
import { DashboardData } from '../types/nba';

interface UseDashboardDataResult {
  data: DashboardData | null;
  isLoading: boolean;
  error: string | null;
  retry: () => void;
}

export function useDashboardData(): UseDashboardDataResult {
  const [data, setData] = useState<DashboardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    async function load() {
      setIsLoading(true);
      setError(null);

      try {
        // Relative path ensures compatibility with GitHub Pages repository subpaths.
        const response = await fetch('./data/dashboard.json', {
          signal: controller.signal,
          cache: 'no-cache'
        });

        if (!response.ok) {
          throw new Error(`Failed to load ./data/dashboard.json (HTTP ${response.status}).`);
        }

        const payload = (await response.json()) as DashboardData;

        if (!payload?.teams?.length || !payload?.cbaRulesBySeason) {
          throw new Error('Exported dashboard dataset is missing required SQLite tables.');
        }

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
  }, [attempt]);

  return { data, isLoading, error, retry };
}
