import { EventEmitter } from 'node:events';

// P3-T05 (D-039): the API's internal notice board. The sampler and ingest *emit* here
// ('stream_status', 'frame_stored'); the WebSocket server (events/socket.js) *listens* and forwards
// to the clients. So the sampler and ingest never know that sockets exist — each file keeps one job.
export const events = new EventEmitter();
