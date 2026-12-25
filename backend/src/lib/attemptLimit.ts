import { HttpError } from '../middleware/errorHandler.js';

/**
 * "No more than `max` in `windowMs`" for one key (an address, an email). Held in memory: there is a
 * single server, and a restart forgetting the counts costs an attacker's few extra tries, not a
 * table to maintain. A second instance would need these in Redis.
 */
export function createAttemptLimit({ max, windowMs }: { max: number; windowMs: number }) {
  const attempts = new Map<string, number[]>();

  function prune(now: number) {
    for (const [key, times] of attempts) {
      const recent = times.filter((at) => now - at < windowMs);
      if (recent.length) attempts.set(key, recent);
      else attempts.delete(key);
    }
  }

  return {
    /** Throws 429 if `key` has used up its attempts. A refused attempt is not counted, so the wait
     * ends on time however often someone retries. */
    check(key: string) {
      prune(Date.now());
      if ((attempts.get(key)?.length ?? 0) >= max) throw new HttpError(429, 'too_many_requests');
    },
    /** Counts an attempt, and returns a way to take back that one alone. */
    count(key: string): () => void {
      const at = Date.now();
      attempts.set(key, [...(attempts.get(key) ?? []), at]);
      return () => {
        const times = attempts.get(key) ?? [];
        const index = times.indexOf(at);
        if (index >= 0)
          attempts.set(
            key,
            times.filter((_, i) => i !== index),
          );
      };
    },
    clear(key: string) {
      attempts.delete(key);
    },
  };
}
