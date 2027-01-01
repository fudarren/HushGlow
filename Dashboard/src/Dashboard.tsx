import { useEffect, useId, useMemo, useState } from 'react';
import { HISTORY_LIMIT, type ActivitySample, type Telemetry, type TelemetrySource } from './telemetry.ts';
import { ACTIVITY_WINDOW_MS, HOUR_MS, activityPath, activitySeries } from './traffic.ts';
import { ChartZoomControls, useChartViewport } from './ChartViewport.tsx';
import { RoadStatus } from './RoadStatus.tsx';
import { TrafficTrends } from './TrafficTrends.tsx';
import { useActivityHistory } from './useActivityHistory.ts';

const LIGHT_COUNT = 3;
const MINUTE_MS = 60_000;

const minuteLabels = new Intl.DateTimeFormat(undefined, { hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });

function Metric({ label, value, unit, detail, accent = false }: {
  label: string; value: number | string; unit?: string; detail: string; accent?: boolean;
}) {
  return (
    <div className={`min-w-0 rounded-xl border px-4 py-5 sm:px-5 sm:py-6 ${accent ? 'border-teal-200 bg-teal-50' : 'border-slate-200 bg-white'}`}>
      <dt className={`text-sm font-medium ${accent ? 'text-teal-900' : 'text-slate-700'}`}>{label}</dt>
      <dd>
        <span className={`mt-3 block wrap-anywhere text-2xl leading-tight font-semibold tracking-tight tabular-nums sm:text-3xl ${accent ? 'text-teal-950' : ''}`}>
          {value}{unit && <> <span className="text-sm font-medium text-slate-700">{unit}</span></>}
        </span>
        <span className="mt-2 block text-xs leading-relaxed text-slate-600 sm:text-sm">{detail}</span>
      </dd>
    </div>
  );
}

function ActivityChart({ recent, load, running, deviceId }: {
  recent: readonly ActivitySample[]; load: TelemetrySource['loadActivity']; running: boolean; deviceId: string;
}) {
  const clipId = useId();
  const hintId = useId();
  const { history, error } = useActivityHistory(load, running);
  const stored = history?.device_id === deviceId ? history : undefined;
  const readings = stored?.points ?? recent;
  const points = useMemo(() => activitySeries(readings), [readings]);
  const latestTime = stored?.now_ms ?? recent.at(-1)![0];
  const bounds = { start: latestTime - ACTIVITY_WINDOW_MS, end: latestTime };
  const viewport = useChartViewport(bounds, MINUTE_MS, 2 * MINUTE_MS);
  const { range, duration } = viewport;
  const peak = useMemo(() => readings.reduce((max, point) => Math.max(max, point[2]), LIGHT_COUNT), [readings]);
  const tick = Math.ceil(peak / 3);
  const top = 3 * tick;
  const levels = [top, 2 * tick, tick, 0];
  const span = duration >= HOUR_MS ? `${+(duration / HOUR_MS).toFixed(1)} h`
    : `${+(duration / MINUTE_MS).toFixed(1)} min`;
  const timeTicks = duration < 2 * MINUTE_MS ? [range.start, range.end] : [range.start, range.start + duration / 2, range.end];

  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="activity-heading">
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2">
        <div>
          <h3 id="activity-heading" className="text-lg font-semibold">
            Road activity <span className="ml-1 inline-block rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{span}</span>
          </h3>
          <div id={hintId} className="mt-2 flex flex-wrap gap-1.5 text-xs text-slate-700">
            <span className="rounded border border-slate-200 px-2 py-1"><strong>Scroll</strong> to zoom</span>
            <span className="rounded border border-slate-200 px-2 py-1"><strong>Drag right</strong> for earlier readings</span>
            <span className="sr-only">Use the left and right arrow keys to browse when the chart is focused.</span>
          </div>
        </div>
        <ChartZoomControls {...viewport} />
      </div>
      {error && <p role="status" className="mt-2 text-sm text-red-800">{error} {stored ? 'Showing the last loaded chart.' : 'Showing recent readings only.'}</p>}
      {!error && !load && <p className="mt-2 text-sm text-slate-600">Saved history is available when connected to the VM.</p>}
      {stored && !points.length && <p className="mt-2 text-sm text-slate-600">No saved road readings yet.</p>}
      <div className="mt-4 mb-5 flex flex-wrap gap-x-5 gap-y-2 text-sm sm:mt-5">
        <span className="flex items-center gap-1.5 text-blue-800">
          <span className="w-4 border-t-2" aria-hidden="true" />Vehicles · 5 s average
        </span>
        <span className="flex items-center gap-1.5 text-amber-800">
          <span className="w-4 border-t-2 border-dashed" aria-hidden="true" />Streetlights on
        </span>
      </div>
      <div className="grid grid-cols-[2rem_minmax(0,1fr)] gap-y-4 text-xs text-slate-600">
        <div className="flex flex-col justify-between leading-none" aria-hidden="true">
          {levels.map((level) => <span key={level} className="-translate-y-1/2">{level}</span>)}
        </div>
        <div {...viewport.plotProps} role="group" aria-label="Road activity timeline" aria-describedby={hintId}>
          <svg viewBox={`0 0 100 ${top}`} preserveAspectRatio="none" role="img" className="pointer-events-none h-44 w-full overflow-visible sm:h-52"
            aria-label="Line chart comparing smoothed road occupancy with active streetlights by local time">
            <defs>
              <clipPath id={clipId}>
                <rect x="0" y={-top} width="100" height={3 * top} />
              </clipPath>
            </defs>
            {levels.map((level) => (
              <line key={level} x1="0" x2="100" y1={top - level} y2={top - level}
                className="stroke-slate-300" vectorEffect="non-scaling-stroke" />
            ))}
            <g clipPath={`url(#${clipId})`}>
              <path d={activityPath(points, range, top, 'lights')} className="fill-none stroke-amber-700 stroke-2"
                strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
              <path d={activityPath(points, range, top, 'vehicles')} className="fill-none stroke-blue-800 stroke-2"
                vectorEffect="non-scaling-stroke" />
            </g>
          </svg>
        </div>
        <div className="col-start-2 flex justify-between gap-2 tabular-nums">
          {timeTicks.map((tick) => (
            <time key={tick} dateTime={new Date(tick).toISOString()}>{minuteLabels.format(tick)}</time>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Dashboard({ source }: { source: TelemetrySource }) {
  const [live, setLive] = useState<{ sample: Telemetry; points: readonly ActivitySample[] }>();
  const [error, setError] = useState<Error | null>(null);
  const [running, setRunning] = useState(true);
  const sample = live?.sample;

  useEffect(() => {
    if (!running) return;
    return source.subscribe((reading) => {
      const received = Date.now();
      setLive((previous) => {
        const sameDevice = previous?.sample.device_id === reading.device_id;
        if (sameDevice && previous.sample.uptime_ms === reading.uptime_ms) return previous;
        const points = sameDevice ? previous.points : [];
        const time = Math.max(received, (points.at(-1)?.[0] ?? 0) + 1);
        return { sample: reading, points: [...points.slice(1 - HISTORY_LIMIT), [time, reading.uptime_ms, reading.vehicles_on_road, reading.active_lights]] };
      });
      setError(null);
    }, setError);
  }, [running, source]);

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-8 sm:py-12 lg:px-12">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-b-2 border-slate-900 pb-5 sm:pb-6">
        <div>
          <p className="text-sm font-semibold text-blue-800">HushGlow</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Road monitoring</h1>
          <p className="mt-2 wrap-anywhere text-sm text-slate-700">{source.label}{sample && <> &middot; Device: {sample.device_id}</>}</p>
        </div>
        <div className="flex items-center gap-3">
          {!running && <span role="status" className="text-sm text-slate-700">Updates paused</span>}
          <button type="button" onClick={() => setRunning((value) => !value)}
            className="min-h-11 cursor-pointer border border-slate-400 px-4 py-2 text-sm hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
            {running ? 'Pause updates' : 'Resume updates'}
          </button>
        </div>
      </header>

      {error && (
        <p role="alert" className="mt-5 text-sm leading-relaxed text-red-800">
          {error.message}
          {sample && ' Showing the last reading.'}
        </p>
      )}
      {!sample && !error && (
        <p role="status" className="mt-4 text-sm text-slate-700">
          {running ? 'Waiting for telemetry.' : 'No readings received yet.'}
        </p>
      )}
      {sample && live && (
        <section className="mt-8 sm:mt-10" aria-labelledby="live-heading">
          <h2 id="live-heading" className="text-2xl font-semibold">Live overview</h2>
          <dl className="mt-4 grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-4">
            <Metric label="Vehicles on road" value={sample.vehicles_on_road}
              detail={`${sample.pending_entries} pending ${sample.pending_entries === 1 ? 'entry' : 'entries'}`} />
            <Metric label="Streetlights on" value={`${sample.active_lights} / ${LIGHT_COUNT}`}
              detail={`Est. draw: ${(sample.power_w * 1000).toFixed(0)} mW`} />
            <Metric label="Energy used" value={(sample.energy_wh * 1000).toFixed(3)} unit="mWh"
              detail={`Always on: ${(sample.baseline_wh * 1000).toFixed(3)} mWh`} />
            <Metric label="Energy savings" accent value={sample.baseline_wh > 0 ? `${sample.savings_percent.toFixed(1)}%` : 'N/A'}
              detail="vs. always on" />
          </dl>
          <div className="mt-4 grid gap-4 sm:mt-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <ActivityChart key={sample.device_id} recent={live.points} load={source.loadActivity} running={running} deviceId={sample.device_id} />
            <RoadStatus sample={sample} />
          </div>
        </section>
      )}
      <TrafficTrends load={source.loadTraffic} running={running} />
    </main>
  );
}
