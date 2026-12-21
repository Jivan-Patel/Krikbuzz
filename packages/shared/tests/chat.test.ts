import { describe, expect, it } from 'vitest';
import { sendChatSchema } from '../src/chat.js';

describe('shared chat schemas', () => {
  it('strips control characters and trims message text', () => {
    const parsed = sendChatSchema.parse({ text: '  Great\u0000 shot!\n  ' });
    expect(parsed.text).toBe('Great shot!');
  });

  it('rejects empty or >300 char messages', () => {
    expect(sendChatSchema.safeParse({ text: '   ' }).success).toBe(false);
    expect(sendChatSchema.safeParse({ text: 'a'.repeat(301) }).success).toBe(false);
  });
});
