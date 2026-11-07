// P3-T03 (D-037): the command line the sampler gives ffmpeg. Kept in its own file so every flag
// can be explained next to it.

/**
 * @param {string} streamUrl e.g. rtsp://mediamtx:8554/live
 * @param {number} fps       how many JPEGs per second we want
 * @returns {string[]}
 */
export function ffmpegArgs(streamUrl, fps) {
  // One flag and its value per line reads better than the formatter's one item per line.
  // prettier-ignore
  return [
    '-hide_banner', // no version banner in the logs
    '-loglevel', 'error', // stderr only carries real errors (shown in GET /api/stream as last_error)
    '-rtsp_transport', 'tcp', // TCP inside Docker: no lost UDP packets, no extra ports
    '-timeout', '5000000', // 5 s (in microseconds) with no data → ffmpeg exits = "stream offline"
    '-threads', '1', // one decoder thread: the default threaded decoder holds frames back (~0.5 s, D-044)
    '-flags', 'low_delay', // hand each frame out as soon as it is decoded (no reordering wait)
    '-i', streamUrl, // read the stream MediaMTX re-serves over RTSP (the phone publishes via WHIP)
    '-an', // ignore audio (the phone sends none; we never store audio)
    '-vf', `fps=${fps}`, // keep only `fps` frames per second out of the 15–30 the camera sends
    '-f', 'image2pipe', // write images one after another…
    '-c:v', 'mjpeg', // …as JPEG
    '-q:v', '3', // JPEG quality (2 = best … 31 = worst); 3 keeps text sharp enough for OCR
    'pipe:1', // …to stdout, where the API reads them
  ];
}
