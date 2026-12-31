import { createRoot } from 'react-dom/client';
import { Dashboard } from './Dashboard.tsx';
import { createLocalTelemetrySource } from './localTelemetry.ts';
import { createVmTelemetrySource } from './vmTelemetry.ts';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Dashboard root element not found');

const deviceId = import.meta.env.VITE_TELEMETRY_DEVICE_ID;
const source = deviceId === undefined ? createLocalTelemetrySource() : createVmTelemetrySource(deviceId);
createRoot(root).render(<Dashboard source={source} />);
