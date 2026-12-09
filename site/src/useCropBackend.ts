import { useCallback, useEffect, useRef, useState } from 'react';
import { cropApi, CropApiError, type SnapshotResponse, type HarnessResult } from './api';
import type { CropKey, ScenarioKey } from './model';

export function useCropBackend(crop: CropKey, scenario: ScenarioKey) {
  const scope = `${crop}:${scenario}`;
  const current = useRef(scope);
  current.current = scope;

  const [loaded, setLoaded] = useState<{ scope: string; data: SnapshotResponse } | null>(null);
  const [error, setError] = useState('');
  const [mutating, setMutating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const lock = useRef(false);
  const fetchSequence = useRef(0);
  const pending = useRef<{ key: string; body: Record<string, unknown> } | null>(null);

  const isCurrentScope = loaded?.scope === scope;
  const switching = Boolean(loaded && !isCurrentScope);
  // Keep previous snapshot visible during crop/scenario switch to avoid full-screen flash
  const data = loaded?.data ?? null;
  const latest = useRef(isCurrentScope ? loaded?.data ?? null : null);
  latest.current = isCurrentScope ? loaded?.data ?? null : null;

  const refresh = useCallback(
    async (signal?: AbortSignal, force = false) => {
      if (lock.current && !force) return;
      const sequence = ++fetchSequence.current;
      setRefreshing(true);
      try {
        const result = await cropApi<SnapshotResponse>(
          `/snapshot?crop=${crop}&scenario=${scenario}`,
          undefined,
          signal,
        );
        if (!signal?.aborted && current.current === scope && sequence === fetchSequence.current) {
          setLoaded({ scope, data: result });
          setError('');
        }
      } catch (e) {
        if (!signal?.aborted && current.current === scope && sequence === fetchSequence.current) {
          setError((e as Error).message);
        }
      } finally {
        if (!signal?.aborted && current.current === scope && sequence === fetchSequence.current) {
          setRefreshing(false);
        }
      }
    },
    [crop, scenario, scope],
  );

  useEffect(() => {
    const abort = new AbortController();
    setError('');
    pending.current = null;
    void refresh(abort.signal, true);
    const interval = setInterval(() => void refresh(abort.signal, false), 30000);
    return () => {
      abort.abort();
      clearInterval(interval);
    };
  }, [refresh]);

  async function mutate(
    path: '/tasks' | `/tasks/${string}/${'assign' | 'start' | 'submit' | 'review'}` | '/reset',
    input: Record<string, unknown>,
  ) {
    if (lock.current || !latest.current) return null;
    lock.current = true;
    setMutating(true);
    setRefreshing(false);
    fetchSequence.current++;
    const key = JSON.stringify({ path, crop, scenario, ...input });
    const body =
      pending.current?.key === key
        ? pending.current.body
        : { crop, scenario, ...input, requestId: crypto.randomUUID(), expectedRevision: latest.current.revision };
    pending.current = { key, body };
    try {
      const result = await cropApi<SnapshotResponse>(path, body);
      pending.current = null;
      if (current.current === scope) {
        setLoaded({ scope, data: result });
        setError('');
      }
      return result;
    } catch (e) {
      if (e instanceof CropApiError && e.status !== 0) pending.current = null;
      throw e;
    } finally {
      lock.current = false;
      setMutating(false);
    }
  }

  async function ask(question: string, plotId: string) {
    if (!latest.current || current.current !== scope) {
      throw new CropApiError('基地或场景正在同步，请稍后再提问。', 0, 'SCOPE_SWITCHING');
    }
    return cropApi<{ answer: string; harness: HarnessResult }>('/assistant', {
      crop: latest.current.snapshot.crop.id,
      scenario: latest.current.snapshot.scenario,
      plotId,
      question,
      requestId: crypto.randomUUID(),
    });
  }

  return {
    data,
    error,
    busy: mutating || switching,
    mutating,
    switching,
    refreshing,
    isCurrentScope,
    refresh,
    mutate,
    ask,
  };
}
