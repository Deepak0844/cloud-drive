/**
 * Runs jobs in the order they arrive, with at most maxActive at a time. A job whose key is already
 * waiting or running is not started again: every caller gets the same promise. Urgent jobs, which
 * someone is waiting for, go before the others.
 *
 * @param {number} maxActive
 * @returns {(key: string, job: () => Promise<any>, options?: { isUrgent?: boolean }) => Promise<any>}
 */
export function createJobQueue(maxActive) {
  const pending = new Map();
  const urgent = new Map(); // key → function that starts the job
  const normal = new Map();
  let active = 0;

  function startNext() {
    const waiting = urgent.size > 0 ? urgent : normal;
    if (active >= maxActive || waiting.size === 0) {
      return;
    }
    const [key, start] = waiting.entries().next().value;
    waiting.delete(key);
    active += 1;
    start();
  }

  return (key, job, { isUrgent = false } = {}) => {
    if (pending.has(key)) {
      if (isUrgent && normal.has(key)) {
        urgent.set(key, normal.get(key));
        normal.delete(key);
      }
      return pending.get(key);
    }
    const result = new Promise((resolve) => {
      (isUrgent ? urgent : normal).set(key, resolve);
    })
      .then(job)
      .finally(() => {
        active -= 1;
        pending.delete(key);
        startNext();
      });
    pending.set(key, result);
    startNext();
    return result;
  };
}

export default createJobQueue;
