/**
 * Groups frequent calls that each carry a list of values. The first call runs at once; values from
 * later calls are collected, without repeats, and passed on together at most once per waitMs.
 *
 * @param {(values: string[]) => void} callback
 * @param {number} waitMs
 * @returns {(values: string[]) => void}
 */
function batchCalls(callback, waitMs) {
  const pending = new Set();
  const state = { timer: null };

  function flush() {
    state.timer = null;
    if (pending.size === 0) return;
    const values = [...pending];
    pending.clear();
    state.timer = setTimeout(flush, waitMs);
    callback(values);
  }

  return (values) => {
    values.forEach((value) => pending.add(value));
    if (!state.timer) flush();
  };
}

// Exports
const ThrottleUtils = { batchCalls };

export default ThrottleUtils;
