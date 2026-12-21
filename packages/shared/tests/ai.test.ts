import { describe, expect, it } from 'vitest';
import { askMatchSchema } from '../src/ai.js';

describe('shared ai schemas', () => {
  it('validates askMatchSchema question length', () => {
    expect(askMatchSchema.parse({ question: '  Who is batting?  ' }).question).toBe(
      'Who is batting?',
    );
    expect(askMatchSchema.safeParse({ question: 'Hi' }).success).toBe(false);
    expect(askMatchSchema.safeParse({ question: 'x'.repeat(301) }).success).toBe(false);
  });
});
