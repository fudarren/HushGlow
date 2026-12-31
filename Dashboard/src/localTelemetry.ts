import type { Signal, Telemetry, TelemetrySource } from './telemetry.ts';

const TELEMETRY_INTERVAL_MS = 1000;
const PASS_SECONDS = 14;
const LED_WATTS = 0.02;

function signal(active: boolean): Signal {
  return active ? 1 : 0;
}

export function nextTelemetry(previous?: Telemetry): Telemetry {
  const uptime_ms = previous ? previous.uptime_ms + TELEMETRY_INTERVAL_MS : 0;
  const second = uptime_ms / TELEMETRY_INTERVAL_MS;
  const phase = second % PASS_SECONDS;
  const leftToRight = Math.floor(second / PASS_SECONDS) % 2 === 0;

  const pending = phase === 4;
  const entering = phase === 5;
  const exiting = phase === 11;
  const onRoad = Number(phase >= 5 && phase < 11);
  const active_lights = phase >= 4 && phase < 11 ? Math.min(3, 1 + Math.floor((phase - 4) / 2)) : 0;

  const entryOuter = signal(phase === 2 || phase === 3);
  const entryInner = signal(phase === 3 || pending);
  const exitInner = signal(phase === 9);
  const exitOuter = signal(phase === 10);

  const entries_ltr = (previous?.entries_ltr ?? 0) + Number(entering && leftToRight);
  const entries_rtl = (previous?.entries_rtl ?? 0) + Number(entering && !leftToRight);
  const exits_ltr = (previous?.exits_ltr ?? 0) + Number(exiting && leftToRight);
  const exits_rtl = (previous?.exits_rtl ?? 0) + Number(exiting && !leftToRight);
  const sampleHours = TELEMETRY_INTERVAL_MS / 3_600_000;
  const energy_wh = (previous?.energy_wh ?? 0) + (previous?.power_w ?? 0) * sampleHours;
  const baseline_wh = 3 * LED_WATTS * uptime_ms / 3_600_000;

  return {
    device_id: 'hushglow-sim-01',
    uptime_ms,
    wifi_connected: false,
    ir1: leftToRight ? entryOuter : exitOuter,
    ir2: leftToRight ? entryInner : exitInner,
    ir3: leftToRight ? exitInner : entryInner,
    ir4: leftToRight ? exitOuter : entryOuter,
    led1: signal(active_lights >= (leftToRight ? 1 : 3)),
    led2: signal(active_lights >= 2),
    led3: signal(active_lights >= (leftToRight ? 3 : 1)),
    active_lights,
    vehicles_on_road: onRoad,
    pending_entries: Number(pending),
    vehicles_ltr: leftToRight ? onRoad : 0,
    vehicles_rtl: leftToRight ? 0 : onRoad,
    entries_ltr,
    entries_rtl,
    exits_ltr,
    exits_rtl,
    total_entries: entries_ltr + entries_rtl,
    total_exits: exits_ltr + exits_rtl,
    returns: 0,
    warnings: 0,
    last_speed_ltr_mps: entering && leftToRight ? 0.0300 : (previous?.last_speed_ltr_mps ?? 0),
    last_speed_rtl_mps: entering && !leftToRight ? 0.0306 : (previous?.last_speed_rtl_mps ?? 0),
    power_w: active_lights * LED_WATTS,
    energy_wh,
    baseline_wh,
    savings_percent: baseline_wh > 0 ? 100 * (1 - energy_wh / baseline_wh) : 0,
  };
}

export function createLocalTelemetrySource(): TelemetrySource {
  let latest = nextTelemetry();

  return {
    label: 'Local test feed',
    subscribe(onSample) {
      onSample(latest);
      const timer = setInterval(() => {
        latest = nextTelemetry(latest);
        onSample(latest);
      }, TELEMETRY_INTERVAL_MS);
      return () => clearInterval(timer);
    },
  };
}
