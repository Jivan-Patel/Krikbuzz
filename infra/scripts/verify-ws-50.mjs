#!/usr/bin/env node
/**
 * Connects 50 WebSocket clients to a public Krikbuzz Live URL,
 * waits for N live ball deliveries, and reports missed balls and fan-out latency.
 *
 * Usage:
 *   node infra/scripts/verify-ws-50.mjs --url https://your-domain.com --matchId demo --balls 3 --clients 50
 *   # For local self-signed Caddy HTTPS:
 *   NODE_TLS_REJECT_UNAUTHORIZED=0 node infra/scripts/verify-ws-50.mjs --url https://localhost --matchId demo --balls 3
 */

function parseArgs(argv) {
  const opts = {
    url: process.env.PUBLIC_URL || 'https://localhost',
    wsUrl: process.env.WS_URL || '',
    matchId: process.env.MATCH_ID || 'demo',
    clients: Number(process.env.CLIENTS || 50),
    balls: Number(process.env.EXPECTED_BALLS || 3),
    timeoutMs: Number(process.env.TIMEOUT_MS || 30000),
  };

  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    const val = argv[i + 1];
    if (!val) continue;
    if (key === '--url') opts.url = val;
    if (key === '--ws-url') opts.wsUrl = val;
    if (key === '--matchId') opts.matchId = val;
    if (key === '--clients') opts.clients = Number(val);
    if (key === '--balls') opts.balls = Number(val);
    if (key === '--timeoutMs') opts.timeoutMs = Number(val);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv);
  const base = opts.url.replace(/\/+$/, '');
  const wsTarget = (opts.wsUrl || base).replace(/\/+$/, '');
  const wsBase = wsTarget.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');

  const matchRes = await fetch(`${base}/api/matches/${encodeURIComponent(opts.matchId)}`);
  if (!matchRes.ok) {
    throw new Error(`Failed to fetch match ${opts.matchId}: HTTP ${matchRes.status}`);
  }
  const { match } = await matchRes.json();
  const recent = match.recentBalls || [];
  const startSeq = recent.length > 0 ? recent[recent.length - 1].seq : 0;

  console.log(
    `Connecting ${opts.clients} clients to ${wsBase}/ws?matchId=${opts.matchId}&since=${startSeq}...`,
  );

  const clientReceived = Array.from({ length: opts.clients }, () => new Map());
  const firstSeenBySeq = new Map();
  const sockets = [];

  await Promise.all(
    Array.from({ length: opts.clients }, (_, idx) =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(
          `${wsBase}/ws?matchId=${encodeURIComponent(opts.matchId)}&since=${startSeq}`,
        );
        sockets.push(ws);

        const timer = setTimeout(() => reject(new Error(`Client ${idx} connect timeout`)), 10000);

        ws.addEventListener('message', (event) => {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'sync_complete') {
            clearTimeout(timer);
            resolve();
            return;
          }
          if (msg.type === 'ball' && msg.seq > startSeq) {
            const now = performance.now();
            if (!firstSeenBySeq.has(msg.seq)) {
              firstSeenBySeq.set(msg.seq, now);
            }
            if (!clientReceived[idx].has(msg.seq)) {
              clientReceived[idx].set(msg.seq, now);
            }
          }
        });

        ws.addEventListener('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      }),
    ),
  );

  console.log(`All ${opts.clients} clients synced. Waiting for ${opts.balls} live balls...`);

  const deadline = Date.now() + opts.timeoutMs;
  while (Date.now() < deadline) {
    const targetSeqs = Array.from(firstSeenBySeq.keys())
      .sort((a, b) => a - b)
      .slice(0, opts.balls);
    if (
      targetSeqs.length >= opts.balls &&
      clientReceived.every((map) => targetSeqs.every((seq) => map.has(seq)))
    ) {
      break;
    }
    await new Promise((r) => setTimeout(r, 50));
  }

  for (const ws of sockets) {
    ws.close();
  }

  const targetSeqs = Array.from(firstSeenBySeq.keys())
    .sort((a, b) => a - b)
    .slice(0, opts.balls);

  let missedCount = 0;
  const latenciesMs = [];

  for (const seq of targetSeqs) {
    const tFirst = firstSeenBySeq.get(seq);
    for (let i = 0; i < opts.clients; i++) {
      const tRecv = clientReceived[i].get(seq);
      if (tRecv === undefined) {
        missedCount++;
      } else {
        latenciesMs.push(tRecv - tFirst);
      }
    }
  }

  if (targetSeqs.length < opts.balls) {
    missedCount += (opts.balls - targetSeqs.length) * opts.clients;
  }

  latenciesMs.sort((a, b) => a - b);
  const maxLatency = latenciesMs.length ? latenciesMs[latenciesMs.length - 1] : Infinity;
  const p95Latency = latenciesMs.length
    ? latenciesMs[Math.min(latenciesMs.length - 1, Math.floor(latenciesMs.length * 0.95))]
    : Infinity;

  console.log('--- Verification Summary ---');
  console.log(`Clients:       ${opts.clients}`);
  console.log(`Balls tested:  ${targetSeqs.length}/${opts.balls} (${targetSeqs.join(', ')})`);
  console.log(`Missed balls:  ${missedCount}`);
  console.log(`p95 spread:    ${p95Latency.toFixed(2)} ms`);
  console.log(`Max spread:    ${maxLatency.toFixed(2)} ms`);

  if (missedCount > 0 || maxLatency >= 1000) {
    console.error('FAIL: Missed balls > 0 or fan-out spread >= 1000 ms');
    process.exit(1);
  }

  console.log('PASS: All 50 clients received every ball within 1 second.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
