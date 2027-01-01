import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '^/api/(telemetry|traffic)/[A-Za-z0-9][A-Za-z0-9_-]{0,63}$': 'http://127.0.0.1:18080',
      '^/api/activity/[A-Za-z0-9][A-Za-z0-9_-]{0,63}(\\?|$)': 'http://127.0.0.1:18080',
    },
  },
});
