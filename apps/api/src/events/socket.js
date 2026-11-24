import { WebSocketServer } from 'ws';
import { wsMessageSchema } from '@blindassist/shared';
import { getStreamStatus } from '../stream/sampler.js';
import { events } from './bus.js';

// P3-T05 (D-039, D-043): push live events to the dashboard (and later the phone) over a WebSocket
// at /ws, on the same port as the HTTP API. Server → client only: what clients send is ignored.
// See docs/services/streaming.md → "Live events".

const HEARTBEAT_MS = 30000; // how often we check that each client is still there

/**
 * Wrap `data` in the { type, at, data } envelope and check it with the shared schema.
 * A wrong shape throws here, in the API, instead of confusing the dashboard later.
 * @param {'stream_status'|'frame_stored'|'qa_answered'} type
 * @param {object} data
 */
function message(type, data) {
  return JSON.stringify(wsMessageSchema.parse({ type, at: new Date().toISOString(), data }));
}

/**
 * Attach the WebSocket server to the API's HTTP server.
 * @param {import('node:http').Server} server
 */
export function attachEventSocket(server) {
  // `path` makes ws refuse an upgrade on any other URL (the client gets an error, not a socket).
  const wss = new WebSocketServer({ server, path: '/ws' });

  /** Send one message to every connected client (serialised once, not once per client). */
  // emit() runs this listener synchronously inside the sampler/ingest, so an error here must be
  // caught: a bad event is logged loudly but never breaks frame storage.
  const broadcast = (type, data) => {
    try {
      const text = message(type, data);
      for (const client of wss.clients) {
        if (client.readyState === client.OPEN) client.send(text);
      }
    } catch (error) {
      console.error(`ws: ${type} message not sent (${error.message})`);
    }
  };
  events.on('stream_status', (status) => broadcast('stream_status', status));
  events.on('frame_stored', (frame) => broadcast('frame_stored', frame));
  events.on('qa_answered', (entry) => broadcast('qa_answered', entry));
  events.on('alert', (alert) => broadcast('alert', alert)); // P7-T09: spoken by the phone

  wss.on('connection', (socket) => {
    socket.isAlive = true;
    socket.on('pong', () => (socket.isAlive = true));
    socket.on('error', () => {}); // a broken client must not crash the API; 'close' cleans up
    // A new client gets the current status at once, so the dashboard never shows "unknown".
    socket.send(message('stream_status', getStreamStatus()));
  });

  // Heartbeat: ping everyone; a client that did not answer the previous ping (phone locked, tab
  // killed, Wi-Fi gone) is dropped, so dead connections do not pile up.
  const timer = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.isAlive) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, HEARTBEAT_MS);
  wss.on('close', () => clearInterval(timer));
}
