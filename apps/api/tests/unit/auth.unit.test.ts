import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

// Ensure env vars exist before importing modules that validate env at load time
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/krikbuzz?schema=public';
process.env.JWT_SECRET =
  process.env.JWT_SECRET ?? 'test-secret-key-at-least-32-characters-long';

describe('password & jwt utilities', () => {
  it('hashes password with Argon2id and verifies it', async () => {
    const { hashPassword, verifyPassword } = await import('../../src/lib/password.js');
    const hash = await hashPassword('SecurePass123!');

    expect(hash).not.toBe('SecurePass123!');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, 'SecurePass123!')).toBe(true);
    expect(await verifyPassword(hash, 'WrongPassword')).toBe(false);
  });

  it('signs and verifies JWT access tokens', async () => {
    const { signAccessToken, verifyAccessToken } = await import('../../src/lib/jwt.js');
    const token = signAccessToken({ sub: 'user-123', role: 'fan' });
    const decoded = verifyAccessToken(token);

    expect(decoded.sub).toBe('user-123');
    expect(decoded.role).toBe('fan');
  });

  it('rejects tampered JWT tokens', async () => {
    const { signAccessToken, verifyAccessToken } = await import('../../src/lib/jwt.js');
    const token = signAccessToken({ sub: 'user-123', role: 'fan' });
    const tampered = `${token.slice(0, -4)}xxxx`;

    expect(() => verifyAccessToken(tampered)).toThrow();
  });
});

describe('requireRole middleware', () => {
  let requireRole: typeof import('../../src/middleware/auth.js').requireRole;

  beforeAll(async () => {
    ({ requireRole } = await import('../../src/middleware/auth.js'));
  });

  it('calls next() when user has an allowed role', () => {
    const req = {
      user: { id: '1', name: 'Admin', email: 'a@b.com', role: 'admin' },
    } as Request;
    const res = {} as Response;
    const next = vi.fn() as unknown as NextFunction;

    requireRole('admin')(req, res, next);
    expect(next).toHaveBeenCalledWith();
  });

  it('passes 403 AppError when user lacks required role', () => {
    const req = {
      user: { id: '2', name: 'Fan', email: 'f@b.com', role: 'fan' },
    } as Request;
    const res = {} as Response;
    const next = vi.fn() as unknown as NextFunction;

    requireRole('admin')(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    const err = (next as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      statusCode: number;
      code: string;
    };
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('FORBIDDEN');
  });

  it('passes 401 AppError when req.user is missing', () => {
    const req = {} as Request;
    const res = {} as Response;
    const next = vi.fn() as unknown as NextFunction;

    requireRole('fan')(req, res, next);
    const err = (next as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      statusCode: number;
    };
    expect(err.statusCode).toBe(401);
  });
});
