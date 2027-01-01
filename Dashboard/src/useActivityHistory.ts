import { useEffect, useState } from 'react';
import type { ActivityHistory, TelemetrySource } from './telemetry.ts';
import { mergeActivity } from './traffic.ts';

export function useActivityHistory(load: TelemetrySource['loadActivity'], running: boolean) {
  const [history, setHistory] = useState<ActivityHistory>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!running || !load) return;
    const subscription = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cursor: number | undefined;
    const refresh = async () => {
      try {
        const batch = await load(cursor, AbortSignal.any([subscription.signal, AbortSignal.timeout(5000)]));
        if (subscription.signal.aborted) return;
        const incremental = cursor !== undefined;
        cursor = batch.points.at(-1)?.[0] ?? cursor;
        setHistory((previous) => incremental && previous?.device_id === batch.device_id
          ? { ...batch, points: mergeActivity(previous.points, batch) } : batch);
        setError('');
      } catch (failure) {
        if (subscription.signal.aborted) return;
        cursor = undefined;
        setError(failure instanceof Error && failure.name === 'Error'
          ? failure.message : 'Could not load road history. Check the IAP tunnel.');
      }
      timer = setTimeout(refresh, 1000);
    };
    void refresh();
    return () => {
      subscription.abort();
      clearTimeout(timer);
    };
  }, [load, running]);

  return { history, error };
}
