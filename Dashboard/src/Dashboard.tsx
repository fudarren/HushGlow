import { useEffect, useState } from 'react';
import { appendTelemetry, HISTORY_LIMIT, type Telemetry, type TelemetrySource } from './telemetry.ts';

const ROAD_DEVICES = ['ir1', 'ir2', 'led1', 'led2', 'led3', 'ir3', 'ir4'] as const;
const LIGHT_COUNT = 3;

function uptime(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function Metric({ label, value, detail }: { label: string; value: number | string; detail: string }) {
  return (
    <div className="p-3 sm:p-4">
      <dt className="text-sm text-slate-700">{label}</dt>
      <dd>
        <span className="my-1 block text-xl font-semibold tabular-nums">{value}</span>
        <span className="block text-xs text-slate-600">{detail}</span>
      </dd>
    </div>
  );
}

function ActivityChart({ history, latest }: { history: readonly Telemetry[]; latest: Telemetry }) {
  const start = history[0]?.uptime_ms ?? latest.uptime_ms;
  const duration = Math.max(1, latest.uptime_ms - start);
  const peak = Math.max(LIGHT_COUNT, ...history.map((sample) => sample.vehicles_on_road));
  const tick = Math.ceil(peak / 3);
  const top = 3 * tick;
  const levels = [top, 2 * tick, tick, 0];

  function stepPath(field: 'vehicles_on_road' | 'active_lights') {
    return history.map((sample, i) => {
      const x = 100 * (sample.uptime_ms - start) / duration;
      const y = top - sample[field];
      return i === 0 ? `M 0 ${y}` : `H ${x} V ${y}`;
    }).join(' ');
  }

  return (
    <section className="min-w-0" aria-labelledby="activity-heading">
      <h2 id="activity-heading" className="text-lg font-semibold">Road activity</h2>
      <p className="mt-1 text-sm text-slate-600">Latest {HISTORY_LIMIT} readings</p>
      <div className="my-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span className="flex items-center gap-1.5 text-blue-800">
          <span className="w-4 border-t-2 border-dashed" aria-hidden="true" />Vehicles on road
        </span>
        <span className="flex items-center gap-1.5 text-amber-800">
          <span className="w-4 border-t-2" aria-hidden="true" />Active lights
        </span>
      </div>
      <div className="grid grid-cols-[2rem_minmax(0,1fr)] gap-y-3 text-xs text-slate-600">
        <div className="flex flex-col justify-between leading-none" aria-hidden="true">
          {levels.map((level) => <span key={level} className="-translate-y-1/2">{level}</span>)}
        </div>
        <svg viewBox={`0 0 100 ${top}`} preserveAspectRatio="none" role="img" className="h-36 w-full overflow-visible"
          aria-label="Line chart comparing vehicles on the road with active streetlights over device uptime">
          {levels.map((level) => (
            <line key={level} x1="0" x2="100" y1={top - level} y2={top - level}
              className="stroke-slate-300" vectorEffect="non-scaling-stroke" />
          ))}
          <path d={stepPath('active_lights')} className="fill-none stroke-amber-700 stroke-2"
            vectorEffect="non-scaling-stroke" />
          <path d={stepPath('vehicles_on_road')} className="fill-none stroke-blue-700 stroke-2"
            strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="col-start-2 flex justify-between gap-2 tabular-nums">
          <span>{uptime(start)}</span>
          <span>Device uptime</span>
          <span>{uptime(latest.uptime_ms)}</span>
        </div>
      </div>
    </section>
  );
}

function RoadStatus({ sample }: { sample: Telemetry }) {
  return (
    <section aria-labelledby="road-heading">
      <h2 id="road-heading" className="text-lg font-semibold">Road status</h2>
      <p className="mt-1 text-sm text-slate-600">Sensors and streetlights, from left to right</p>
      <ul className="my-4 grid grid-cols-7 border-y border-slate-300 max-[360px]:grid-cols-4">
        {ROAD_DEVICES.map((key) => {
          const isLight = key.startsWith('led');
          const active = sample[key] === 1;
          const status = isLight ? (active ? 'On' : 'Off') : (active ? 'Blocked' : 'Clear');
          return (
            <li key={key} className="py-2 text-center text-xs">
              <strong>{key.toUpperCase()}</strong>
              <span className={`block ${active ? 'font-semibold' : 'text-slate-600'}`}>{status}</span>
            </li>
          );
        })}
      </ul>
      <table className="w-full text-left text-sm">
        <caption className="pb-1 text-left font-semibold">Confirmed traffic by direction</caption>
        <thead className="border-b border-slate-300 text-slate-700">
          <tr>
            <th scope="col" className="py-1.5">Direction</th>
            <th scope="col" className="text-right">Entries</th>
            <th scope="col" className="text-right">Exits</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 tabular-nums">
          <tr>
            <th scope="row" className="py-1.5 font-normal">Left to right</th>
            <td className="text-right">{sample.entries_ltr}</td>
            <td className="text-right">{sample.exits_ltr}</td>
          </tr>
          <tr>
            <th scope="row" className="py-1.5 font-normal">Right to left</th>
            <td className="text-right">{sample.entries_rtl}</td>
            <td className="text-right">{sample.exits_rtl}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

export function Dashboard({ source }: { source: TelemetrySource }) {
  const [history, setHistory] = useState<readonly Telemetry[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const [running, setRunning] = useState(true);
  const sample = history.at(-1);

  useEffect(() => {
    if (!running) return;
    return source.subscribe((reading) => {
      setHistory((previous) => appendTelemetry(previous, reading));
      setError(null);
    }, setError);
  }, [running, source]);

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
      <header className="border-b border-slate-300 pb-4">
        <p className="text-sm text-slate-600">HushGlow</p>
        <h1 className="mt-1 text-3xl font-semibold">Road monitoring</h1>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-700">
            {source.label}{sample && <> &middot; Device: {sample.device_id}</>}
          </p>
          <div className="flex items-center gap-3">
            {!running && <span role="status" className="text-sm text-slate-700">Updates paused</span>}
            <button type="button" onClick={() => setRunning((value) => !value)}
              className="cursor-pointer border border-slate-400 px-3 py-1.5 text-sm hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
              {running ? 'Pause updates' : 'Resume updates'}
            </button>
          </div>
        </div>
      </header>

      {error && (
        <p role="alert" className="mt-4 text-sm text-red-800">
          Could not receive telemetry: {error.message}
          {sample && ' Showing the last received reading.'}
        </p>
      )}
      {!sample && !error && (
        <p role="status" className="mt-4 text-sm text-slate-700">
          {running ? 'Waiting for telemetry.' : 'No readings received yet.'}
        </p>
      )}
      {sample && (
        <>
          <dl className="my-6 grid grid-cols-2 gap-px border border-slate-300 bg-slate-300 lg:grid-cols-4 [&>div]:bg-white">
            <Metric label="Vehicles on road" value={sample.vehicles_on_road}
              detail={`${sample.pending_entries} pending ${sample.pending_entries === 1 ? 'entry' : 'entries'}`} />
            <Metric label="Streetlights on" value={`${sample.active_lights} / ${LIGHT_COUNT}`}
              detail={`${(sample.power_w * 1000).toFixed(0)} mW estimated draw`} />
            <Metric label="Energy used" value={`${(sample.energy_wh * 1000).toFixed(3)} mWh`}
              detail={`${(sample.baseline_wh * 1000).toFixed(3)} mWh always-on baseline`} />
            <Metric label="Energy savings" value={sample.baseline_wh > 0 ? `${sample.savings_percent.toFixed(1)}%` : 'N/A'}
              detail="Compared with all lights always on" />
          </dl>
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <ActivityChart history={history} latest={sample} />
            <RoadStatus sample={sample} />
          </div>
        </>
      )}
    </main>
  );
}
