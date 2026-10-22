import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// host/allowedHosts: true lets the dashboard be opened from other devices on the LAN (e.g. the demo laptop's IP).
export default defineConfig({
  plugins: [react()],
  server: { host: true, port: 5173, allowedHosts: true },
});
