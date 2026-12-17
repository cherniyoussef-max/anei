import { redis } from "@/server/cache/redis";

/**
 * Close the shared Redis client so the test file can exit.
 * The app keeps one client open for the whole process; under `node --test` an open socket
 * keeps the file alive until the runner times it out (seen in CI, where Redis is available).
 * Use it as `test.after(closeRedisForTests)`.
 */
export async function closeRedisForTests(): Promise<void> {
  if (!redis?.isOpen) return;
  try {
    await redis.quit();
  } catch {
    // Already closing or the connection dropped: nothing left to release.
  }
}
