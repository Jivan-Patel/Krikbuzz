import { describe, expect, it } from 'vitest';
import { LocalRuleModerator } from '../../src/chat/moderator.js';
import { ChatRateLimiter, DuplicateMessageGuard } from '../../src/chat/rateLimiter.js';

describe('chat moderation & rate limiting', () => {
  it('blocks English/Hindi/Hinglish abuse, obfuscated terms, threats, URLs, and spam while allowing cricket talk', async () => {
    const mod = new LocalRuleModerator();
    expect((await mod.moderate('What a six!')).allowed).toBe(true);
    expect((await mod.moderate('what a scam of a review')).allowed).toBe(true);
    expect((await mod.moderate('Classic cover drive on glass pitch')).allowed).toBe(true);

    expect((await mod.moderate('You are an idiot')).allowed).toBe(false);
    expect((await mod.moderate('you are a chutiya')).allowed).toBe(false);
    expect((await mod.moderate('madarchod team')).allowed).toBe(false);
    expect((await mod.moderate('kill yourself loser')).allowed).toBe(false);
    expect((await mod.moderate('f u c k you')).allowed).toBe(false);
    expect((await mod.moderate('F.U.C.K.!! fuuuuck chu7iyaaa')).allowed).toBe(false);
    expect((await mod.moderate('Check https://spam.example')).allowed).toBe(false);
    expect((await mod.moderate('aaaaaaaaaaaaaaa')).allowed).toBe(false);
  });

  it('enforces 5 messages per user per 10 seconds', () => {
    const limiter = new ChatRateLimiter(5, 10_000);
    const t0 = 1_000_000;

    for (let i = 0; i < 5; i++) {
      expect(limiter.consume('u1', t0 + i * 100)).toBe(true);
    }
    // 6th message within 10s blocked
    expect(limiter.consume('u1', t0 + 1000)).toBe(false);
    // Other user unaffected
    expect(limiter.consume('u2', t0 + 1000)).toBe(true);
    // Allowed again after 10s window expires
    expect(limiter.consume('u1', t0 + 10_001)).toBe(true);
  });

  it('detects duplicate messages within window', () => {
    const dup = new DuplicateMessageGuard(15_000);
    expect(dup.isDuplicate('u1', 'm1', 'Great shot!', 1000)).toBe(false);
    expect(dup.isDuplicate('u1', 'm1', '  great shot! ', 2000)).toBe(true);
    expect(dup.isDuplicate('u1', 'm1', 'Great shot!', 20_000)).toBe(false);
  });
});
