import { describe, expect, it } from 'vitest';
import { loginSchema, signupSchema } from '../src/auth.js';

describe('shared auth schemas', () => {
  it('normalizes email and trims name on signup', () => {
    const parsed = signupSchema.parse({
      name: '  John Doe  ',
      email: '  John.Doe@Example.COM  ',
      password: 'securePassword123',
    });

    expect(parsed).toEqual({
      name: 'John Doe',
      email: 'john.doe@example.com',
      password: 'securePassword123',
    });
  });

  it('rejects short password on signup', () => {
    const result = signupSchema.safeParse({
      name: 'John',
      email: 'john@example.com',
      password: 'short',
    });

    expect(result.success).toBe(false);
  });

  it('normalizes email on login', () => {
    const parsed = loginSchema.parse({
      email: ' FAN@Example.com ',
      password: 'secret',
    });

    expect(parsed.email).toBe('fan@example.com');
  });
});
