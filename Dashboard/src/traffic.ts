import type { ActivityHistory, ActivitySample, TrafficHistory, TrafficHour } from './telemetry.ts';

export const HOUR_MS = 3_600_000;
export const ACTIVITY_WINDOW_MS = 24 * HOUR_MS;
const HOURS = 24;
const PEAK_COVERAGE_MS = 45 * 60_000;
const SMOOTH_MS = 5000;

export type ChartRange = { start: number; end: number };

export function chartWindow(bounds: ChartRange, duration: number, minimum: number, position = bounds.end, anchor = 1): ChartRange {
  const width = Math.min(bounds.end - bounds.start, Math.max(minimum, Math.round(duration)));
  const start = Math.max(bounds.start, Math.min(bounds.end - width, Math.round(position - width * anchor)));
  return { start, end: start + width };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isHour(value: unknown): value is number {
  return isCount(value) && value % HOUR_MS === 0;
}

function isTrafficHour(value: unknown): value is TrafficHour {
  return isRecord(value) && isHour(value.hour_ms) && isCount(value.entries_ltr)
    && isCount(value.entries_rtl) && isCount(value.observed_ms)
    && value.observed_ms > 0 && value.observed_ms <= HOUR_MS;
}

export function isTrafficHistory(value: unknown, deviceId: string): value is TrafficHistory {
  if (!isRecord(value) || value.device_id !== deviceId || !isHour(value.current_hour_ms)
      || !Array.isArray(value.hours) || value.hours.length > HOURS) return false;
  const last = value.current_hour_ms;
  const first = last - (HOURS - 1) * HOUR_MS;
  let previous = first - HOUR_MS;
  for (const hour of value.hours) {
    if (!isTrafficHour(hour) || hour.hour_ms <= previous || hour.hour_ms > last) return false;
    previous = hour.hour_ms;
  }
  return true;
}

export function trafficSummary(history: TrafficHistory) {
  const byHour = new Map(history.hours.map((hour) => [hour.hour_ms, hour]));
  const hours = Array.from({ length: HOURS }, (_, index) => {
    const hour_ms = history.current_hour_ms - (HOURS - 1 - index) * HOUR_MS;
    return byHour.get(hour_ms) ?? { hour_ms, entries_ltr: 0, entries_rtl: 0, observed_ms: 0 };
  });
  const total = (hour: TrafficHour) => hour.entries_ltr + hour.entries_rtl;
  const eligible = hours.filter((hour) => hour.hour_ms < history.current_hour_ms && hour.observed_ms >= PEAK_COVERAGE_MS);
  const max = Math.max(0, ...eligible.map(total));
  return {
    hours,
    coveredMs: hours.reduce((n, hour) => n + hour.observed_ms, 0),
    left: hours.reduce((n, hour) => n + hour.entries_ltr, 0),
    right: hours.reduce((n, hour) => n + hour.entries_rtl, 0),
    peaks: max > 0 ? eligible.filter((hour) => total(hour) === max) : [],
    hasEligibleHour: eligible.length > 0,
  };
}

export function isActivityHistory(value: unknown, deviceId: string, after = -1): value is ActivityHistory {
  if (!isRecord(value) || value.device_id !== deviceId || !isCount(value.now_ms) || !Array.isArray(value.points)) return false;
  const now = value.now_ms;
  let previous = after;
  return value.points.every((point: unknown) => {
    if (!Array.isArray(point) || point.length !== 4) return false;
    const [time, uptime, vehicles, lights] = point;
    if (!isCount(time) || time <= previous || time < now - ACTIVITY_WINDOW_MS || time > now
      || !isCount(uptime) || !isCount(vehicles) || !isCount(lights) || lights > 3) return false;
    previous = time;
    return true;
  });
}

export function mergeActivity(previous: readonly ActivitySample[], batch: ActivityHistory): readonly ActivitySample[] {
  const cutoff = batch.now_ms - ACTIVITY_WINDOW_MS;
  let first = 0;
  while (first < previous.length && previous[first]![0] < cutoff) first++;
  return first || batch.points.length ? [...previous.slice(first), ...batch.points] : previous;
}

export function activitySeries(history: readonly ActivitySample[]) {
  let segmentStart = 0;
  return history.map((sample, i) => {
    const [time, uptime, occupancy, lights] = sample;
    const before = history[i - 1];
    const gap = !before || time - before[0] > SMOOTH_MS || uptime <= before[1] || uptime - before[1] > SMOOTH_MS;
    if (gap) segmentStart = i;
    let vehicles = occupancy;
    if (!gap) {
      const start = Math.max(history[segmentStart]![0], time - SMOOTH_MS);
      let area = 0;
      let end = time;
      for (let j = i - 1; j >= segmentStart && end > start; j--) {
        const [received, , count] = history[j]!;
        const from = Math.max(start, received);
        area += (end - from) * count;
        end = from;
      }
      vehicles = area / (time - start);
    }
    return { time, gap, vehicles, lights };
  });
}

type ActivityPoint = ReturnType<typeof activitySeries>[number];

export function activityPath(points: readonly ActivityPoint[], range: ChartRange, top: number, field: 'vehicles' | 'lights') {
  const duration = range.end - range.start;
  const commands: string[] = [];
  let bucket: { bin: number; first: ActivityPoint; low: ActivityPoint; high: ActivityPoint; last: ActivityPoint } | undefined;

  function flush() {
    if (!bucket) return;
    const { first, low, high, last } = bucket;
    const ordered = [...new Set([first, low, high, last])].sort((a, b) => a.time - b.time);
    for (const point of ordered) {
      const x = 100 * (point.time - range.start) / duration;
      const y = top - point[field];
      if (point.gap || commands.length === 0) {
        commands.push(`M ${x} ${y} h ${x >= 100 ? -0.15 : 0.15} M ${x} ${y}`);
      } else {
        commands.push(field === 'vehicles' ? `L ${x} ${y}` : `H ${x} V ${y}`);
      }
    }
  }

  for (let i = 0; i < points.length; i++) {
    const point = points[i]!;
    if (point.time < range.start && (points[i + 1]?.time ?? -Infinity) < range.start) continue;
    const nextBin = Math.floor(800 * (point.time - range.start) / duration);
    if (!bucket || nextBin !== bucket.bin || point.gap) {
      flush();
      bucket = { bin: nextBin, first: point, low: point, high: point, last: point };
    } else {
      if (point[field] < bucket.low[field]) bucket.low = point;
      if (point[field] > bucket.high[field]) bucket.high = point;
      bucket.last = point;
    }
    if (point.time > range.end) break;
  }
  flush();
  return commands.join(' ');
}
