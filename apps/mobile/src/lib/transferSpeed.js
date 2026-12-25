export const WINDOW_MS = 5000;

/**
 * @param {{ time: number, bytes: number }[]} samples
 * @param {{ time: number, bytes: number }} sample  `time` in milliseconds, `bytes` transferred so far
 * @returns {{ time: number, bytes: number }[]} the samples of the last 5 seconds
 */
export function addSample(samples, sample) {
  return [...samples.filter(({ time }) => sample.time - time <= WINDOW_MS), sample];
}

/** @returns {number|null} bytes per second */
export function getSpeed(samples) {
  if (samples.length < 2) return null;
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (last.time <= first.time) return null;
  return ((last.bytes - first.bytes) * 1000) / (last.time - first.time);
}

/** @returns {number|null} */
export function getSecondsLeft(speed, bytesLeft) {
  return speed > 0 ? Math.ceil(bytesLeft / speed) : null;
}
