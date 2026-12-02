import sharp from 'sharp';

// D-094: privacy. Before a frame is saved, the head area of every detected person is blurred, so
// bystanders are never stored, shown on the dashboard or sent to the AI provider recognisably.
// There is no face model: the area comes from the "person" box that YOLO already gave us.

const JPEG_QUALITY = 90; // high enough that signs stay readable for the AI answer
const MIN_SIGMA = 3; // even a tiny, far-away head gets a real blur

/**
 * The head area of one person box, in pixels: a square at the top of the box, as tall as the box
 * is wide. A standing person's box is about 2.5× taller than wide, so the square covers the head
 * and shoulders; for a close-up the box is almost square and the whole box is blurred.
 * @param {number[]} bbox  [x1, y1, x2, y2] as fractions 0-1 of the image (from YOLO)
 * @param {number} width   of the upright image, in pixels
 * @param {number} height
 * @returns {{left: number, top: number, width: number, height: number} | null}  null = too small
 */
function headArea([x1, y1, x2, y2], width, height) {
  const left = Math.max(0, Math.round(x1 * width));
  const top = Math.max(0, Math.round(y1 * height));
  const boxWidth = Math.min(width, Math.round(x2 * width)) - left;
  const boxHeight = Math.min(height, Math.round(y2 * height)) - top;
  const side = Math.min(boxWidth, boxHeight); // the square never leaves the box
  if (boxWidth < 1 || side < 1) return null;
  return { left, top, width: boxWidth, height: side };
}

/**
 * @param {Buffer} image  the uploaded JPEG or PNG bytes
 * @param {{label: string, bbox: number[]}[]} objects  what vision detected on this image
 * @returns {Promise<Buffer>}  the image to save: unchanged (same bytes) when nobody was detected
 */
export async function blurHeads(image, objects) {
  const people = objects.filter((o) => o.label === 'person');
  if (people.length === 0) return image;

  // Decode once to raw pixels, turned upright from the EXIF orientation: OpenCV does the same
  // when vision reads the image, so YOLO's boxes describe this upright picture.
  const { data, info } = await sharp(image).rotate().raw().toBuffer({ resolveWithObject: true });
  const raw = { raw: { width: info.width, height: info.height, channels: info.channels } };

  const patches = [];
  for (const person of people) {
    const area = headArea(person.bbox, info.width, info.height);
    if (!area) continue;
    // Cut the square out, blur it (stronger for bigger heads), keep it lossless until the end.
    const sigma = Math.max(MIN_SIGMA, area.width / 6);
    const input = await sharp(data, raw).extract(area).blur(sigma).png().toBuffer();
    patches.push({ input, left: area.left, top: area.top });
  }

  // Paste the blurred squares back and save in the uploaded format (the file extension follows it).
  const { format } = await sharp(image).metadata();
  const result = sharp(data, raw).composite(patches);
  return format === 'png'
    ? result.png().toBuffer()
    : result.jpeg({ quality: JPEG_QUALITY }).toBuffer();
}
