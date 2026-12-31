import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createVmTelemetrySource } from '../src/vmTelemetry.ts';

const fixture = readFileSync(new URL('../../Cloud/telemetry-check.json', import.meta.url), 'utf8');

test('reads a firmware snapshot for the configured device and retries after a failed read', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const responses = [
    new Response(null, { status: 404 }),
    new Response('<html>Not JSON</html>'),
    Response.json({ ...JSON.parse(fixture), led1: true }),
    Response.json({ ...JSON.parse(fixture), device_id: 'other-device' }),
    new Response(fixture, { headers: { 'Content-Type': 'application/json' } }),
  ];
  const request: typeof fetch = async (input, options) => {
    assert.equal(input, '/api/telemetry/vm-check');
    assert.equal(options?.cache, 'no-store');
    const response = responses.shift();
    assert.ok(response);
    return response;
  };
  const errors: string[] = [];
  const samples: unknown[] = [];
  const stop = createVmTelemetrySource('vm-check', request).subscribe(
    (reading) => samples.push(reading),
    (error) => errors.push(error.message),
  );
  t.after(stop);
  for (let i = 0; i < 4; i++) {
    await new Promise<void>((done) => setImmediate(done));
    t.mock.timers.tick(1000);
  }
  await new Promise<void>((done) => setImmediate(done));
  assert.deepEqual(errors, [
    'No reading found for device vm-check.',
    'Telemetry endpoint did not return valid JSON.',
    'Telemetry endpoint returned an invalid snapshot for device vm-check.',
    'Telemetry endpoint returned an invalid snapshot for device vm-check.',
  ]);
  assert.deepEqual(samples, [JSON.parse(fixture)]);
});

test('unsubscribing aborts an in-flight request without notifying the view', async (t) => {
  const onSample = t.mock.fn();
  const onError = t.mock.fn();
  let signal: AbortSignal | undefined;
  const request = t.mock.fn<typeof fetch>(async (_input, options) => {
    signal = options?.signal ?? undefined;
    return new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal?.reason), { once: true });
    });
  });
  const stop = createVmTelemetrySource('vm-check', request).subscribe(onSample, onError);
  assert.equal(signal?.aborted, false);
  stop();
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(signal?.aborted, true);
  assert.equal(onSample.mock.callCount(), 0);
  assert.equal(onError.mock.callCount(), 0);
});
