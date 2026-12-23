import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { createRealtimeServer } from './server.js';

const server = createRealtimeServer();

server.httpServer.listen(env.REALTIME_PORT, () => {
  console.log(`Krikbuzz Realtime WS listening on port ${env.REALTIME_PORT} (${env.NODE_ENV})`);
});

async function shutdown(signal: string) {
  console.log(`Realtime received ${signal}, shutting down...`);
  await server.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
