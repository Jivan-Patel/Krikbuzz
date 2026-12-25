/* global __ENV */
import http from 'k6/http';
import ws from 'k6/ws';
import { check, sleep } from 'k6';

export const options = {
  scenarios: {
    rest_api: {
      executor: 'ramping-vus',
      exec: 'restScenario',
      startVUs: 1,
      stages: [
        { duration: '15s', target: 50 },
        { duration: '30s', target: 100 },
        { duration: '10s', target: 0 },
      ],
    },
    ws_subscribers: {
      executor: 'constant-vus',
      exec: 'wsScenario',
      vus: 50,
      duration: '45s',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<250'],
    http_req_failed: ['rate<0.01'],
  },
};

const API_URL = __ENV.API_URL || 'http://localhost:4000';
const WS_URL = __ENV.WS_URL || 'ws://localhost:4001';
const MATCH_ID = __ENV.MATCH_ID || '';

export function restScenario() {
  const health = http.get(`${API_URL}/api/health`);
  check(health, { 'health 200': (r) => r.status === 200 });

  const matches = http.get(`${API_URL}/api/matches`);
  check(matches, { 'matches 200': (r) => r.status === 200 });
  sleep(0.5);
}

export function wsScenario() {
  if (!MATCH_ID) {
    sleep(1);
    return;
  }

  ws.connect(`${WS_URL}/ws?matchId=${MATCH_ID}&since=0`, {}, (socket) => {
    socket.on('open', () => {
      socket.setTimeout(() => socket.close(), 15000);
    });
  });
}
