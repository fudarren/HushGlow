import { isTelemetry, type Telemetry, type TelemetrySource } from './telemetry.ts';

const DEVICE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const POLL_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 5000;

async function readLatest(deviceId: string, signal: AbortSignal, request: typeof fetch): Promise<Telemetry> {
  let response: Response;
  try {
    response = await request(`/api/telemetry/${deviceId}`, { signal, cache: 'no-store' });
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof TypeError) throw new Error('Cannot reach the telemetry endpoint. Check the IAP tunnel.');
    throw error;
  }
  if (response.status === 404) throw new Error(`No reading found for device ${deviceId}.`);
  if (!response.ok) throw new Error(`Telemetry endpoint returned HTTP ${response.status}. Check the IAP tunnel and VM service.`);

  let reading: unknown;
  try {
    reading = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('Telemetry endpoint did not return valid JSON.');
    throw error;
  }
  if (!isTelemetry(reading) || reading.device_id !== deviceId) {
    throw new Error(`Telemetry endpoint returned an invalid snapshot for device ${deviceId}.`);
  }
  return reading;
}

export function createVmTelemetrySource(deviceId: string, request: typeof fetch = fetch): TelemetrySource {
  return {
    label: 'Google Cloud VM',
    subscribe(onSample, onError) {
      if (!DEVICE_ID.test(deviceId)) {
        onError(new Error('Set VITE_TELEMETRY_DEVICE_ID to a valid device ID.'));
        return () => {};
      }

      const subscription = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;

      async function poll() {
        const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
        const signal = AbortSignal.any([subscription.signal, timeout]);
        let reading: Telemetry | undefined;
        try {
          reading = await readLatest(deviceId, signal, request);
        } catch (error) {
          if (subscription.signal.aborted) return;
          if (timeout.aborted) onError(new Error('Telemetry request timed out. Check the IAP tunnel.'));
          else onError(error instanceof Error ? error : new Error('Telemetry request failed.'));
        }
        if (subscription.signal.aborted) return;
        if (reading) onSample(reading);
        if (!subscription.signal.aborted) timer = setTimeout(poll, POLL_DELAY_MS);
      }

      void poll();
      return () => {
        subscription.abort();
        clearTimeout(timer);
      };
    },
  };
}
