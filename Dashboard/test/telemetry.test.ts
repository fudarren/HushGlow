import assert from 'node:assert/strict';
import test from 'node:test';
import { nextTelemetry } from '../src/localTelemetry.ts';
import { appendTelemetry, type Telemetry } from '../src/telemetry.ts';

function snapshots(count: number) {
  const frames: Telemetry[] = [];
  for (let i = 0; i < count; i++) frames.push(nextTelemetry(frames.at(-1)));
  return (second: number) => {
    const frame = frames[second];
    assert.ok(frame, `Missing snapshot at ${second}s`);
    return frame;
  };
}

test('initial JSON matches the firmware field names and types', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(nextTelemetry())), {
    device_id: 'hushglow-sim-01',
    uptime_ms: 0,
    wifi_connected: false,
    ir1: 0, ir2: 0, ir3: 0, ir4: 0,
    led1: 0, led2: 0, led3: 0,
    active_lights: 0,
    vehicles_on_road: 0,
    pending_entries: 0,
    vehicles_ltr: 0,
    vehicles_rtl: 0,
    entries_ltr: 0,
    entries_rtl: 0,
    exits_ltr: 0,
    exits_rtl: 0,
    total_entries: 0,
    total_exits: 0,
    returns: 0,
    warnings: 0,
    last_speed_ltr_mps: 0,
    last_speed_rtl_mps: 0,
    power_w: 0,
    energy_wh: 0,
    baseline_wh: 0,
    savings_percent: 0,
  });
});

test('lights lead each vehicle in its direction and counts change after clearance', () => {
  const at = snapshots(26);
  const leftPending = at(4);
  assert.equal(leftPending.ir2, 1);
  assert.equal(leftPending.pending_entries, 1);
  assert.equal(leftPending.total_entries, 0);
  assert.equal(leftPending.vehicles_on_road, 0);
  assert.deepEqual([leftPending.led1, leftPending.led2, leftPending.led3], [1, 0, 0]);
  assert.equal(at(5).vehicles_ltr, 1);
  assert.equal(at(5).entries_ltr, 1);
  assert.equal(at(5).pending_entries, 0);
  assert.equal(at(8).active_lights, 3);
  assert.equal(at(10).ir4, 1);
  assert.equal(at(10).exits_ltr, 0);
  assert.equal(at(11).exits_ltr, 1);
  assert.equal(at(11).vehicles_on_road, 0);
  assert.equal(at(11).active_lights, 0);

  const rightPending = at(18);
  assert.equal(rightPending.ir3, 1);
  assert.deepEqual([rightPending.led1, rightPending.led2, rightPending.led3], [0, 0, 1]);
  assert.equal(at(19).vehicles_rtl, 1);
  assert.equal(at(19).entries_rtl, 1);
  assert.equal(at(24).ir1, 1);
  assert.equal(at(25).exits_rtl, 1);
  assert.equal(at(25).total_entries, 2);
  assert.equal(at(25).total_exits, 2);
  assert.equal(at(25).vehicles_on_road, 0);
  assert.equal(at(25).active_lights, 0);
});

test('integrates LED power by the second and compares against an always-on baseline', () => {
  const at = snapshots(13);
  assert.equal(at(4).energy_wh, 0);
  assert.equal(at(8).power_w, 0.06);
  const exit = at(11);
  const idle = at(12);
  assert.equal(exit.uptime_ms, 11_000);
  assert.ok(Math.abs(exit.energy_wh - 0.30 / 3600) < 1e-12);
  assert.equal(idle.energy_wh, exit.energy_wh);
  assert.ok(Math.abs(idle.baseline_wh - 0.72 / 3600) < 1e-12);
  assert.ok(Math.abs(idle.savings_percent - (1 - 0.30 / 0.72) * 100) < 1e-9);
});

test('retains the latest 60 distinct readings, including when a source repeats the latest', () => {
  const at = snapshots(65);
  let history: readonly Telemetry[] = [];
  for (let second = 0; second < 65; second++) {
    history = appendTelemetry(history, at(second));
    history = appendTelemetry(history, { ...at(second) });
  }
  assert.deepEqual(history, Array.from({ length: 60 }, (_, i) => at(i + 5)));
});

test('starts a new chart on device restart or switch', () => {
  const at = snapshots(10);
  const history = [at(8), at(9)];
  assert.deepEqual(appendTelemetry(history, at(0)), [at(0)]);
  const otherDevice = { ...at(9), device_id: 'hushglow-02' };
  assert.deepEqual(appendTelemetry(history, otherDevice), [otherDevice]);
});
