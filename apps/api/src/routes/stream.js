import { Router } from 'express';
import { streamSettingsSchema, streamStatusSchema } from '@blindassist/shared';
import { getStreamStatus, updateSettings } from '../stream/sampler.js';

// /api/stream — the live stream sampler's status (P3-T03, D-041) and settings (P3-T04, D-042).
export const streamRouter = Router();

streamRouter.get('/', (_req, res) => {
  res.json(streamStatusSchema.parse(getStreamStatus()));
});

// Change fps and/or eco mode. A bad body (no key, fps out of range, unknown key…) → 400.
// The reply is the status right after the change: ffmpeg is restarting, so `state` may still
// say "live" for a moment, but `fps` and `eco` already show the new values.
streamRouter.post('/settings', (req, res) => {
  const body = streamSettingsSchema.parse(req.body ?? {});
  res.json(streamStatusSchema.parse(updateSettings(body)));
});
