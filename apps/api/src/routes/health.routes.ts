import { Router, type Request, type Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

export const healthRouter = Router();

healthRouter.get('/health', async (_req: Request, res: Response) => {
  const uptimeSec = Math.round(process.uptime());
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({ status: 'ok', db: 'ok', uptimeSec });
  } catch {
    res.status(503).json({ status: 'degraded', db: 'error', uptimeSec });
  }
});

healthRouter.get(
  '/metrics',
  requireAuth,
  requireRole('admin'),
  async (_req: Request, res: Response) => {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [activeLiveMatches, totalUsers, aiCallsLast24h] = await Promise.all([
      prisma.match.count({ where: { status: 'live' } }),
      prisma.user.count(),
      prisma.aiUsageLog.count({ where: { createdAt: { gte: since24h } } }),
    ]);

    res.status(200).json({
      uptimeSec: Math.round(process.uptime()),
      activeLiveMatches,
      totalUsers,
      aiCallsLast24h,
    });
  },
);
