import { z } from 'zod';

// Zod schemas shared by the API, the dashboard and (later) the mobile app.
// Every message that crosses a service boundary is validated with one of these,
// so a wrong shape fails loudly instead of causing a silent bug.

/** Shape every service returns from GET /health. */
export const healthSchema = z.object({
  service: z.string(),
  status: z.literal('ok'),
});

/** @typedef {z.infer<typeof healthSchema>} Health */

export * from './vision.js';
export * from './sessions.js';
export * from './frames.js';
export * from './search.js';
export * from './retention.js';
export * from './stream.js';
export * from './events.js';
export * from './provider.js';
export * from './assistant.js';
export * from './questionWords.js';
