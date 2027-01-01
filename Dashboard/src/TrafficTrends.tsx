import { useEffect, useId, useState } from 'react';
import { useChartViewport } from './ChartViewport.tsx';
import type { TelemetrySource, TrafficHistory, TrafficHour } from './telemetry.ts';
import { HOUR_MS, trafficSummary } from './traffic.ts';

const hourFormat = new Intl.DateTimeFormat(undefined, { hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const timezone = hourFormat.resolvedOptions().timeZone;
const HOURS_PER_VIEW = 12;

function interval(hour: number) {
  return `${dateFormat.format(hour)}, ${hourRange(hour)}`;
}

function hourRange(hour: number) {
  return `${hourFormat.format(hour)} to ${hourFormat.format(hour + HOUR_MS)}`;
}

function coverage(ms: number) {
  return ms < 60_000 ? '<1 min' : `${Math.floor(ms / 60_000).toLocaleString()} min`;
}

function HourlyChart({ hours, currentHour, max }: { hours: readonly TrafficHour[]; currentHour: number; max: number }) {
  const hintId = useId();
  const last = currentHour / HOUR_MS + 1;
  const first = last - hours.length;
  const viewport = useChartViewport({ start: first, end: last }, HOURS_PER_VIEW, HOURS_PER_VIEW, false);
  const { range: { start, end }, duration, plotProps } = viewport;
  const visible = hours.slice(start - first, end - first);
  const timeLabel = (ms: number) => `${dateFormat.format(ms)}, ${hourFormat.format(ms)}`;

  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">
          Entries per hour <span className="text-sm font-normal text-slate-600">(0 to {max})</span>
        </h3>
        <div id={hintId} className="flex flex-wrap gap-1.5 text-xs text-slate-700">
          <span className="rounded bg-slate-100 px-2 py-1 tabular-nums">{duration} of {hours.length} hours</span>
          <span className="rounded border border-slate-200 px-2 py-1"><strong>Drag right</strong> for earlier hours</span>
          <span className="sr-only">Use the left and right arrow keys to browse when the chart is focused.</span>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm text-slate-600">
        <span className="border-l-8 border-blue-800 pl-1.5">Left to right</span>
        <span className="border-l-8 border-blue-300 pl-1.5">Right to left</span>
        <span className="border-l-8 border-slate-300 pl-1.5">No data</span>
      </div>
      <div {...plotProps} role="group" aria-label="Hourly traffic timeline" aria-describedby={hintId}>
        <div className="mt-4 grid gap-x-1 sm:gap-x-2" style={{ gridTemplateColumns: `repeat(${duration}, minmax(0, 1fr))` }}>
          <div className="col-span-full grid h-36 grid-cols-subgrid border-b border-slate-300 sm:h-44" aria-hidden="true">
            {visible.map((hour) => (
              <div key={hour.hour_ms} title={`${interval(hour.hour_ms)}: ${hour.observed_ms ? `${hour.entries_ltr + hour.entries_rtl} entries` : 'No data'}`}
                className="mx-auto flex h-full w-full max-w-16 flex-col justify-end">
                {hour.observed_ms ? (
                  <>
                    <div className="bg-blue-300" style={{ height: `${100 * hour.entries_rtl / max}%` }} />
                    <div className="bg-blue-800" style={{ height: `${100 * hour.entries_ltr / max}%` }} />
                    {!hour.entries_ltr && !hour.entries_rtl && <div className="h-0.5 bg-blue-800" />}
                  </>
                ) : <div className="h-0.5 bg-slate-300" />}
              </div>
            ))}
          </div>
          {visible.map(({ hour_ms }) => (
            <time key={hour_ms} dateTime={new Date(hour_ms).toISOString()}
              className="mt-1.5 justify-self-center text-xs leading-tight whitespace-nowrap text-slate-700 tabular-nums max-sm:rotate-180 max-sm:[writing-mode:vertical-rl]">
              {hourFormat.format(hour_ms)}
            </time>
          ))}
        </div>
      </div>
      <div className="mt-2 flex justify-between gap-3 text-xs tabular-nums text-slate-600">
        <span>{timeLabel(start * HOUR_MS)}</span>
        <span className="text-right">{end === last ? 'Current hour · in progress' : timeLabel(end * HOUR_MS)}</span>
      </div>
    </div>
  );
}

function HourlyCounts({ hours }: { hours: readonly TrafficHour[] }) {
  const groups = new Map<string, TrafficHour[]>();
  for (const hour of [...hours].reverse()) {
    const date = dayFormat.format(hour.hour_ms);
    const group = groups.get(date);
    if (group) group.push(hour);
    else groups.set(date, [hour]);
  }

  return (
    <details className="group mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white text-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-4 font-semibold hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-700 sm:px-5 [&::-webkit-details-marker]:hidden">
        Hourly counts
        <span className="rounded bg-slate-100 px-2.5 py-1 text-xs text-slate-700 group-open:hidden" aria-hidden="true">Show</span>
        <span className="hidden rounded bg-slate-100 px-2.5 py-1 text-xs text-slate-700 group-open:inline" aria-hidden="true">Hide</span>
      </summary>
      <div tabIndex={0} role="region" aria-label="Scrollable hourly counts"
        className="max-h-96 overflow-auto border-t border-slate-200 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-700">
        <table className="w-full table-fixed text-left text-xs tabular-nums sm:text-sm">
          <caption className="sr-only">Hourly counts in {timezone}</caption>
          <thead className="sticky top-0 bg-slate-100 text-slate-700">
            <tr>
              <th scope="col" className="w-[31%] px-3 py-3 sm:px-5">Hour start</th>
              <th scope="col" className="w-[23%] px-1 py-3 text-right sm:px-3">Left to right</th>
              <th scope="col" className="w-[23%] px-1 py-3 text-right sm:px-3">Right to left</th>
              <th scope="col" className="w-[23%] pr-3 pl-1 text-right sm:pr-5">Observed</th>
            </tr>
          </thead>
          {[...groups].map(([date, rows]) => (
            <tbody key={date} aria-label={date} className="divide-y divide-slate-100">
              <tr className="border-t-2 border-slate-300 bg-blue-50">
                <th scope="rowgroup" colSpan={4} className="px-3 py-2.5 font-semibold text-slate-900 sm:px-5">{date}</th>
              </tr>
              {rows.map((hour) => (
                <tr key={hour.hour_ms} className="hover:bg-slate-50">
                  <th scope="row" className="px-3 py-2.5 font-medium sm:px-5">
                    <time dateTime={new Date(hour.hour_ms).toISOString()} title={interval(hour.hour_ms)}>
                      {hourFormat.format(hour.hour_ms)}
                    </time>
                  </th>
                  {hour.observed_ms ? (
                    <>
                      <td className="wrap-anywhere px-1 text-right font-medium sm:px-3">{hour.entries_ltr.toLocaleString()}</td>
                      <td className="wrap-anywhere px-1 text-right font-medium sm:px-3">{hour.entries_rtl.toLocaleString()}</td>
                      <td className="pr-3 pl-1 text-right text-slate-700 sm:pr-5">{coverage(hour.observed_ms)}</td>
                    </>
                  ) : (
                    <td colSpan={3} className="pr-3 text-right text-slate-600 sm:pr-5">No data</td>
                  )}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </details>
  );
}

export function TrafficTrends({ load, running }: { load: TelemetrySource['loadTraffic']; running: boolean }) {
  const [history, setHistory] = useState<TrafficHistory>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!running || !load) return;
    const subscription = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const next = await load(AbortSignal.any([subscription.signal, AbortSignal.timeout(5000)]));
        if (subscription.signal.aborted) return;
        setHistory(next);
        setError('');
      } catch (failure) {
        if (subscription.signal.aborted) return;
        setError(failure instanceof Error && failure.name === 'Error'
          ? failure.message : 'Could not load traffic history. Check the IAP tunnel.');
      }
      timer = setTimeout(refresh, 30_000);
    };
    void refresh();
    return () => {
      subscription.abort();
      clearTimeout(timer);
    };
  }, [load, running]);

  const stats = history && trafficSummary(history);
  const peak = stats?.peaks[0];
  const max = Math.max(1, ...(stats?.hours.map((hour) => hour.entries_ltr + hour.entries_rtl) ?? []));

  return (
    <section className="mt-10 border-t border-slate-300 pt-7 sm:mt-12 sm:pt-8" aria-labelledby="trends-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="trends-heading" className="scroll-mt-6 text-2xl font-semibold">Traffic trends</h2>
        <p className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="rounded bg-slate-100 px-2 py-1 font-medium text-slate-800">Past 24 hours</span>
          {timezone}
        </p>
      </div>
      {!load && <p className="mt-3 text-sm text-slate-600">Hourly history is available when connected to the VM.</p>}
      {error && <p className="mt-3 text-sm leading-relaxed text-red-800" role="status">{error}{stats && ' Showing the last loaded history.'}</p>}
      {load && !error && !stats && <p className="mt-3 text-sm text-slate-600">{running ? 'Loading traffic history…' : 'History updates paused.'}</p>}
      {stats && !stats.coveredMs && (
        <p className="mt-3 text-sm text-slate-600">No hourly history yet. Counts start once the VM receives consecutive readings.</p>
      )}
      {history && stats && stats.coveredMs > 0 && (
        <>
          <dl className="mt-5 grid gap-3 md:grid-cols-3 [&>div]:rounded-xl [&>div]:border [&>div]:border-slate-200 [&>div]:p-4 sm:[&>div]:p-5">
            <div className="bg-blue-50">
              <dt className="text-sm font-medium text-blue-900">Confirmed entries</dt>
              <dd className="mt-2 text-2xl leading-tight font-semibold text-blue-950 tabular-nums sm:text-3xl">{(stats.left + stats.right).toLocaleString()}</dd>
              <dd className="mt-2 text-sm text-slate-600">{stats.left} left to right · {stats.right} right to left</dd>
            </div>
            <div>
              <dt className="text-sm font-medium text-slate-700">Busiest completed hour</dt>
              <dd className="mt-2 text-lg leading-snug font-semibold tabular-nums sm:text-xl">
                {peak ? interval(peak.hour_ms) : stats.hasEligibleHour ? 'No entries in eligible hours' : 'Not enough coverage yet'}
              </dd>
              <dd className="mt-2 text-sm text-slate-600">
                {peak && <>{peak.entries_ltr + peak.entries_rtl} entries{stats.peaks.length > 1 && ` (+${stats.peaks.length - 1} tied)`} · </>}
                45 min coverage minimum
              </dd>
            </div>
            <div>
              <dt className="text-sm font-medium text-slate-700">Feed coverage</dt>
              <dd className="mt-2 text-2xl leading-tight font-semibold tabular-nums sm:text-3xl">
                {coverage(stats.coveredMs)}
              </dd>
              <dd className="mt-2 text-sm text-slate-600">Gaps are not counted</dd>
            </div>
          </dl>
          <HourlyChart key={history.device_id} hours={stats.hours} currentHour={history.current_hour_ms} max={max} />
          <HourlyCounts hours={stats.hours} />
        </>
      )}
    </section>
  );
}
