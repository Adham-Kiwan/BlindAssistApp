import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Where the API really is: http://api:3000 inside Docker (docker-compose.yml), localhost on the Mac.
const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:3000';
// Where MediaMTX's WebRTC port is, for the video player's signalling (D-055).
const mediamtxTarget = process.env.MEDIAMTX_PROXY_TARGET ?? 'http://localhost:8889';

// host/allowedHosts: true lets the dashboard be opened from other devices on the LAN (e.g. the demo laptop's IP).
// proxy (D-054): the browser only talks to the page's own address and Vite forwards these paths,
// so the API needs no CORS code and relative image URLs like /api/frames/7/thumb work as they are.
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
    proxy: {
      '/api': apiTarget,
      '/ws': { target: apiTarget, ws: true },
      '/live/whep': mediamtxTarget,
    },
  },
});
