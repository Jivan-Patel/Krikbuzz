import { getRedisClient } from '../lib/redis.js';

export class ChatRateLimiter {
  private readonly timestamps = new Map<string, number[]>();

  constructor(
    private readonly maxMessages = 5,
    private readonly windowMs = 10_000,
    private readonly keyPrefix = 'krikbuzz:rl:chat',
  ) {}

  consume(userId: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const prev = (this.timestamps.get(userId) ?? []).filter((t) => t > cutoff);

    if (prev.length >= this.maxMessages) {
      this.timestamps.set(userId, prev);
      return false;
    }

    prev.push(now);
    this.timestamps.set(userId, prev);
    return true;
  }

  async consumeDistributed(userId: string): Promise<boolean> {
    const redis = getRedisClient();
    if (!redis) {
      return this.consume(userId);
    }

    const key = `${this.keyPrefix}:${userId}`;
    try {
      const count = await redis.incr(key);
      if (count === 1) {
        await redis.pexpire(key, this.windowMs);
      }
      return count <= this.maxMessages;
    } catch {
      return this.consume(userId);
    }
  }

  reset(): void {
    this.timestamps.clear();
  }

  async resetDistributed(): Promise<void> {
    this.reset();
    const redis = getRedisClient();
    if (!redis) return;
    try {
      const keys = await redis.keys(`${this.keyPrefix}:*`);
      if (keys.length > 0) {
        await redis.del(...keys);
      }
    } catch {
      // Ignore Redis cleanup failure in tests
    }
  }
}

export class DuplicateMessageGuard {
  private readonly lastSeen = new Map<string, { normalized: string; timestamp: number }>();

  constructor(private readonly windowMs = 15_000) {}

  isDuplicate(userId: string, matchId: string, text: string, now = Date.now()): boolean {
    const key = `${userId}:${matchId}`;
    const normalized = text.trim().toLowerCase();
    const prev = this.lastSeen.get(key);

    if (prev && prev.normalized === normalized && now - prev.timestamp < this.windowMs) {
      return true;
    }

    this.lastSeen.set(key, { normalized, timestamp: now });
    return false;
  }

  reset(): void {
    this.lastSeen.clear();
  }
}
