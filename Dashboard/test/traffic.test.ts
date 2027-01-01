import assert from 'node:assert/strict';
import test from 'node:test';
import type { ActivitySample } from '../src/telemetry.ts';
import { ACTIVITY_WINDOW_MS, activityPath, activitySeries, chartWindow, HOUR_MS, isActivityHistory, isTrafficHistory, mergeActivity, trafficSummary } from '../src/traffic.ts';

test('peak selection excludes incomplete hours and reports ties without treating gaps as observed', () => {
  const hour = (index: number, left: number, right: number, minutes: number) =>
    ({ hour_ms: index * HOUR_MS, entries_ltr: left, entries_rtl: right, observed_ms: minutes * 60_000 });
  const history = {
    device_id: 'test-device', current_hour_ms: 30 * HOUR_MS,
    hours: [hour(25, 2, 5, 45), hour(26, 7, 0, 50), hour(28, 50, 10, 44), hour(30, 100, 0, 59)],
  };
  assert.equal(isTrafficHistory(history, 'test-device'), true);
  assert.equal(isTrafficHistory({ ...history, hours: [hour(25, 1, 0, 61)] }, 'test-device'), false);
  const stats = trafficSummary(history);
  assert.deepEqual(stats.peaks.map((bucket) => bucket.hour_ms / HOUR_MS), [25, 26]);
  assert.equal(stats.hours.length, 24);
  assert.equal(stats.hours.find((bucket) => bucket.hour_ms === 29 * HOUR_MS)?.observed_ms, 0);
  assert.equal(stats.left + stats.right, 174);
  assert.equal(stats.coveredMs, 198 * 60_000);
});

test('occupancy uses a time-weighted trailing window, leaves lights raw, and breaks on gaps', () => {
  const history: ActivitySample[] = [
    [0, 10_000, 1, 0], [2000, 12_000, 4, 0], [6000, 16_000, 0, 2],
    [12_000, 22_000, 3, 0], [13_000, 1000, 2, 1],
  ];
  const smooth = activitySeries(history);
  assert.deepEqual(smooth.map((point) => point.vehicles), [1, 1, 3.4, 3, 2]);
  assert.deepEqual(smooth.map((point) => point.gap), [true, false, false, true, true]);
  assert.deepEqual(smooth.map((point) => point.lights), [0, 0, 2, 0, 1]);
  assert.equal(activityPath(smooth, { start: 1000, end: 3000 }, 5, 'vehicles').includes('L 50 4'), true);
  assert.equal(activityPath(smooth, { start: 7000, end: 11_000 }, 5, 'vehicles').includes(' L '), false);
});

test('incremental road history keeps valid points within a rolling 24 hours', () => {
  const previous: ActivitySample[] = [[999, 1, 1, 0], [1000, 2, 1, 0]];
  const now = ACTIVITY_WINDOW_MS + 1000;
  const newPoint: ActivitySample = [now, 1, 0, 3];
  const batch = { device_id: 'test-device', now_ms: now, points: [newPoint] };
  assert.equal(isActivityHistory(batch, 'test-device', 1000), true);
  assert.equal(isActivityHistory({ ...batch, points: [newPoint, newPoint] }, 'test-device'), false);
  assert.equal(isActivityHistory({ ...batch, points: [previous[0]] }, 'test-device'), false);
  assert.deepEqual(mergeActivity(previous, batch), [previous[1], newPoint]);
});

test('zoom keeps the time under the cursor and clamps to the available history', () => {
  const bounds = { start: 10_000, end: 70_000 };
  assert.deepEqual(chartWindow(bounds, 20_000, 5000, 40_000, 0.25), { start: 35_000, end: 55_000 });
  assert.deepEqual(chartWindow(bounds, 1_000, 5000, 40_000, 0.25), { start: 38_750, end: 43_750 });
  assert.deepEqual(chartWindow(bounds, 120_000, 5000, 40_000, 0.25), bounds);
  assert.deepEqual(chartWindow({ start: 0, end: 2_000 }, 5_000, 5000), { start: 0, end: 2_000 });
});

test('panning maintains the duration and cannot move outside buffered readings', () => {
  const bounds = { start: 10_000, end: 70_000 };
  assert.deepEqual(chartWindow(bounds, 20_000, 5000, 45_000), { start: 25_000, end: 45_000 });
  assert.deepEqual(chartWindow(bounds, 20_000, 5000, 15_000), { start: 10_000, end: 30_000 });
  assert.deepEqual(chartWindow(bounds, 20_000, 5000, 90_000), { start: 50_000, end: 70_000 });
});

test('hourly chart zooms to whole hour buckets and can reach both ends of the 24-hour window', () => {
  const bounds = { start: 100, end: 124 };
  const zoomed = chartWindow(bounds, 8, 1, 112, 0.5);
  assert.deepEqual(zoomed, { start: 108, end: 116 });
  assert.deepEqual(chartWindow(bounds, 0.3, 1, 112), { start: 111, end: 112 });
  assert.deepEqual(chartWindow(bounds, 8, 1, 102), { start: 100, end: 108 });
  assert.deepEqual(chartWindow(bounds, 8, 1, 128), { start: 116, end: 124 });
});
