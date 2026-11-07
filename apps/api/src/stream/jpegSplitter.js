// P3-T03 (D-037): ffmpeg writes JPEG after JPEG into one byte stream (stdout) with nothing between
// them. This cuts that stream back into single images.
//
// Every JPEG starts with the bytes FF D8 ("start of image") and ends with FF D9 ("end of image").
// Inside the compressed picture data a real 0xFF byte is always written as FF 00 ("byte stuffing"),
// so FF D9 cannot appear by accident in the middle of an image. (A JPEG with an embedded thumbnail
// would contain a second FF D9, but ffmpeg's mjpeg encoder never adds one.)

const START = Buffer.from([0xff, 0xd8]);
const END = Buffer.from([0xff, 0xd9]);

/**
 * Feed it chunks in the order they arrive; it calls `onJpeg` once per complete image.
 * A chunk can hold half an image, or the end of one and the start of the next: the unfinished part
 * waits in `pending` until the next chunk.
 * @param {(jpeg: Buffer) => void} onJpeg
 * @returns {(chunk: Buffer) => void}
 */
export function createJpegSplitter(onJpeg) {
  let pending = Buffer.alloc(0);

  return function push(chunk) {
    pending = Buffer.concat([pending, chunk]);
    for (;;) {
      const start = pending.indexOf(START);
      if (start === -1) {
        pending = Buffer.alloc(0); // no image has started: nothing worth keeping
        return;
      }
      const end = pending.indexOf(END, start + START.length);
      if (end === -1) {
        pending = pending.subarray(start); // image not finished yet: wait for more bytes
        return;
      }
      // Buffer.from copies the bytes, so the image does not keep the whole `pending` buffer alive.
      onJpeg(Buffer.from(pending.subarray(start, end + END.length)));
      pending = pending.subarray(end + END.length);
    }
  };
}
