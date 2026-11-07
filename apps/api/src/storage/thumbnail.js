import sharp from 'sharp';

// P2-T02 (D-022): small preview images for the dashboard timeline and the phone's evidence view.
// A 640x480 frame is ~50 KB; the thumbnail is ~10 KB, so a page of 50 frames loads quickly.
export const THUMB_WIDTH = 320;
const THUMB_QUALITY = 70;

/**
 * Read an image's size and format without decoding all of its pixels.
 * @param {Buffer} image
 * @returns {Promise<{width: number, height: number, format: string}>}
 */
export async function imageInfo(image) {
  const { width, height, format } = await sharp(image).metadata();
  return { width, height, format };
}

/**
 * Make a 320-px-wide JPEG copy, keeping the aspect ratio.
 * `withoutEnlargement` leaves images that are already smaller untouched in size.
 * @param {Buffer} image JPEG or PNG bytes
 * @returns {Promise<Buffer>}
 */
export function makeThumbnail(image) {
  return sharp(image)
    .rotate() // respect the phone's EXIF orientation, if any
    .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
    .jpeg({ quality: THUMB_QUALITY })
    .toBuffer();
}
