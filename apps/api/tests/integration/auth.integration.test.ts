import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

const devDbUrl = process.env.DATABASE_URL;
const testDbUrl = process.env.TEST_DATABASE_URL;

if (!testDbUrl) {
  throw new Error('TEST_DATABASE_URL must be set to run database integration tests.');
}
if (devDbUrl && testDbUrl === devDbUrl) {
  throw new Error('TEST_DATABASE_URL must not match DATABASE_URL (development database).');
}

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = testDbUrl;
process.env.JWT_SECRET =
  process.env.JWT_SECRET ?? 'test-secret-key-at-least-32-characters-long';

const { createApp } = await import('../../src/app.js');
const { prisma } = await import('../../src/lib/prisma.js');
const { requireAuth, requireRole } = await import('../../src/middleware/auth.js');
const { hashPassword } = await import('../../src/lib/password.js');

const app = createApp((expressApp) => {
  // Mount a test-only admin route before the 404 handler to verify server-side role enforcement
  expressApp.get('/api/test-admin-only', requireAuth, requireRole('admin'), (_req, res) => {
    res.status(200).json({ ok: true });
  });
});

beforeAll(async () => {
  await prisma.$connect();
  await prisma.user.count();
});

beforeEach(async () => {
  await prisma.user.deleteMany({});
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('GET /api/health', () => {
  it('returns status ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok' });
  });
});

describe('Auth integration (PostgreSQL)', () => {
  it('signs up a fan user, normalizes email, and hides passwordHash', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'John Doe',
      email: '  John@Example.COM  ',
      password: 'securePassword123',
      role: 'admin', // Must be ignored
    });

    expect(res.status).toBe(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toEqual({
      id: expect.any(String),
      name: 'John Doe',
      email: 'john@example.com',
      role: 'fan',
    });
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  it('rejects duplicate email on signup with 409', async () => {
    await request(app).post('/api/auth/signup').send({
      name: 'John',
      email: 'john@example.com',
      password: 'securePassword123',
    });

    const dup = await request(app).post('/api/auth/signup').send({
      name: 'John Two',
      email: 'JOHN@example.com',
      password: 'securePassword123',
    });

    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_EXISTS');
  });

  it('logs in with valid credentials and returns generic 401 on invalid', async () => {
    await request(app).post('/api/auth/signup').send({
      name: 'Jane',
      email: 'jane@example.com',
      password: 'securePassword123',
    });

    const ok = await request(app).post('/api/auth/login').send({
      email: 'JANE@example.com',
      password: 'securePassword123',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toEqual(expect.any(String));
    expect(ok.body.user.email).toBe('jane@example.com');

    const badPass = await request(app).post('/api/auth/login').send({
      email: 'jane@example.com',
      password: 'wrongPassword',
    });
    expect(badPass.status).toBe(401);
    expect(badPass.body.error.message).toBe('Invalid email or password');

    const unknown = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'wrongPassword',
    });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.message).toBe('Invalid email or password');
  });

  it('returns current user on GET /api/auth/me and rejects invalid/missing tokens', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      name: 'Fan User',
      email: 'fan@example.com',
      password: 'securePassword123',
    });

    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${signup.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('fan@example.com');

    const noToken = await request(app).get('/api/auth/me');
    expect(noToken.status).toBe(401);

    const badToken = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer invalid.jwt.token');
    expect(badToken.status).toBe(401);

    const jwt = await import('jsonwebtoken');
    const expiredToken = jwt.default.sign(
      { sub: signup.body.user.id, role: 'fan' },
      process.env.JWT_SECRET!,
      { algorithm: 'HS256', expiresIn: -10 },
    );
    const expiredRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);
  });

  it('enforces admin role on protected routes', async () => {
    const fanSignup = await request(app).post('/api/auth/signup').send({
      name: 'Regular Fan',
      email: 'regular@example.com',
      password: 'securePassword123',
    });

    const fanAttempt = await request(app)
      .get('/api/test-admin-only')
      .set('Authorization', `Bearer ${fanSignup.body.token}`);
    expect(fanAttempt.status).toBe(403);

    const adminHash = await hashPassword('AdminPass123!');
    await prisma.user.create({
      data: {
        name: 'Admin',
        email: 'admin@example.com',
        passwordHash: adminHash,
        role: 'admin',
      },
    });

    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'admin@example.com',
      password: 'AdminPass123!',
    });

    const adminAttempt = await request(app)
      .get('/api/test-admin-only')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(adminAttempt.status).toBe(200);
    expect(adminAttempt.body).toEqual({ ok: true });
  });
});
