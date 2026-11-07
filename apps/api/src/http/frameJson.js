import { frameSchema } from '@blindassist/shared';

/**
 * Turn a `frames` row (selected with FRAME_COLUMNS) into the public frame JSON.
 * frameSchema only keeps the fields it lists, so the internal file paths are never sent out.
 * Used by GET /api/frames/:id and by every search endpoint, so all return the same shape.
 * @param {object} row
 * @returns {import('@blindassist/shared').Frame}
 */
export function toApiFrame(row) {
  return frameSchema.parse({
    ...row,
    captured_at: row.captured_at.toISOString(),
    image_url: `/api/frames/${row.id}/image`,
    thumb_url: `/api/frames/${row.id}/thumb`,
  });
}
