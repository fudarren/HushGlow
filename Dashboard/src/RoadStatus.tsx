import type { Telemetry } from './telemetry.ts';

const SENSORS = [['ir1', 39], ['ir2', 104], ['ir3', 336], ['ir4', 401]] as const;
const LIGHTS = [['led1', 148], ['led2', 220], ['led3', 292]] as const;

export function RoadStatus({ sample }: { sample: Telemetry }) {
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="road-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="road-heading" className="text-lg font-semibold">Road status</h3>
        <span className="text-xs font-medium text-slate-600">Top view</span>
      </div>
      <svg viewBox="0 0 440 220" className="mt-4 w-full rounded-lg border border-slate-200 bg-slate-50"
        role="img" aria-label="Road layout from left to right"
        aria-describedby="road-readings">
        <rect x="12" y="82" width="416" height="11" rx="3" className="fill-emerald-200" />
        <rect x="12" y="160" width="416" height="11" rx="3" className="fill-emerald-200" />
        <rect x="12" y="93" width="416" height="67" className="fill-slate-800" />
        <path d="M12 98H428 M12 155H428" className="stroke-slate-500" />
        <path d="M19 126.5H421" strokeDasharray="21 13" strokeWidth="2" className="stroke-slate-300" />
        {LIGHTS.map(([device, x]) => {
          const on = sample[device] === 1;
          return (
            <g key={device}>
              <text x={x} y="24" textAnchor="middle" className="fill-slate-800 text-[18px] font-semibold">{device.toUpperCase()}</text>
              <text x={x} y="44" textAnchor="middle" className={`text-[17px] ${on ? 'fill-amber-800 font-semibold' : 'fill-slate-600'}`}>
                {on ? 'On' : 'Off'}
              </text>
              {on && <path d={`M${x} 84 L${x - 29} 149 Q${x} 160 ${x + 29} 149Z`} className="fill-amber-300/40" />}
              <path d={`M${x - 16} 83V71 Q${x - 16} 65 ${x - 10} 65H${x}`} className="fill-none stroke-slate-500" strokeWidth="2.5" />
              <rect x={x - 7} y="62" width="14" height="9" rx="3" className={on ? 'fill-amber-300 stroke-amber-700' : 'fill-slate-300 stroke-slate-500'} />
            </g>
          );
        })}
        {SENSORS.map(([device, x]) => {
          const blocked = sample[device] === 1;
          return (
            <g key={device}>
              <path d={`M${x} 92V162`} strokeWidth={blocked ? 2 : 1} strokeDasharray="4 4"
                className={blocked ? 'stroke-orange-400' : 'stroke-teal-300/65'} />
              <rect x={x - 7} y="84" width="14" height="10" rx="2" className={blocked ? 'fill-orange-400 stroke-orange-800' : 'fill-teal-300 stroke-teal-800'} />
              <text x={x} y="189" textAnchor="middle" className="fill-slate-800 text-[18px] font-semibold">{device.toUpperCase()}</text>
              <text x={x} y="209" textAnchor="middle" className={`text-[17px] ${blocked ? 'fill-orange-800 font-semibold' : 'fill-teal-800'}`}>
                {blocked ? 'Blocked' : 'Clear'}
              </text>
            </g>
          );
        })}
      </svg>
      <p id="road-readings" className="sr-only">
        {SENSORS.map(([device]) => `${device.toUpperCase()} ${sample[device] ? 'blocked' : 'clear'}`).join(', ')}.
        {' '}{LIGHTS.map(([device]) => `${device.toUpperCase()} ${sample[device] ? 'on' : 'off'}`).join(', ')}.
      </p>
    </section>
  );
}
