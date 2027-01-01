export type Signal = 0 | 1;

export interface Telemetry {
  device_id: string;
  uptime_ms: number;
  wifi_connected: boolean;
  ir1: Signal;
  ir2: Signal;
  ir3: Signal;
  ir4: Signal;
  led1: Signal;
  led2: Signal;
  led3: Signal;
  active_lights: number;
  vehicles_on_road: number;
  pending_entries: number;
  vehicles_ltr: number;
  vehicles_rtl: number;
  entries_ltr: number;
  entries_rtl: number;
  exits_ltr: number;
  exits_rtl: number;
  total_entries: number;
  total_exits: number;
  returns: number;
  warnings: number;
  last_speed_ltr_mps: number;
  last_speed_rtl_mps: number;
  power_w: number;
  energy_wh: number;
  baseline_wh: number;
  savings_percent: number;
}

export interface TelemetrySource {
  readonly label: string;
  readonly loadTraffic?: (signal: AbortSignal) => Promise<TrafficHistory>;
  readonly loadActivity?: (after: number | undefined, signal: AbortSignal) => Promise<ActivityHistory>;
  subscribe(onSample: (sample: Telemetry) => void, onError: (error: Error) => void): () => void;
}

export type ActivitySample = readonly [time: number, uptime: number, vehicles: number, lights: number];

export interface ActivityHistory {
  device_id: string;
  now_ms: number;
  points: readonly ActivitySample[];
}

export interface TrafficHour {
  hour_ms: number;
  entries_ltr: number;
  entries_rtl: number;
  observed_ms: number;
}

export interface TrafficHistory {
  device_id: string;
  current_hour_ms: number;
  hours: TrafficHour[];
}

function isSignal(value: unknown): boolean {
  return value === 0 || value === 1;
}

function isMeasurement(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isCounter(value: unknown): value is number {
  return isMeasurement(value) && Number.isInteger(value) && value <= 0xffffffff;
}

const telemetryFields: Record<keyof Telemetry, (value: unknown) => boolean> = {
  device_id: (value) => typeof value === 'string',
  uptime_ms: isCounter,
  wifi_connected: (value) => typeof value === 'boolean',
  ir1: isSignal,
  ir2: isSignal,
  ir3: isSignal,
  ir4: isSignal,
  led1: isSignal,
  led2: isSignal,
  led3: isSignal,
  active_lights: (value) => isCounter(value) && value <= 3,
  vehicles_on_road: isCounter,
  pending_entries: isCounter,
  vehicles_ltr: isCounter,
  vehicles_rtl: isCounter,
  entries_ltr: isCounter,
  entries_rtl: isCounter,
  exits_ltr: isCounter,
  exits_rtl: isCounter,
  total_entries: isCounter,
  total_exits: isCounter,
  returns: isCounter,
  warnings: isCounter,
  last_speed_ltr_mps: isMeasurement,
  last_speed_rtl_mps: isMeasurement,
  power_w: isMeasurement,
  energy_wh: isMeasurement,
  baseline_wh: isMeasurement,
  savings_percent: (value) => isMeasurement(value) && value <= 100,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isTelemetry(value: unknown): value is Telemetry {
  return isRecord(value)
    && Object.entries(telemetryFields).every(([key, check]) => Object.hasOwn(value, key) && check(value[key]));
}

export const HISTORY_LIMIT = 60;

export function appendTelemetry(history: readonly Telemetry[], sample: Telemetry): readonly Telemetry[] {
  const last = history.at(-1);
  if (!last || last.device_id !== sample.device_id || last.uptime_ms > sample.uptime_ms) {
    return [sample];
  }
  if (last.uptime_ms === sample.uptime_ms) return history;
  return [...history.slice(1 - HISTORY_LIMIT), sample];
}
