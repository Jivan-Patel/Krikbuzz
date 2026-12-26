import { describe, expect, it } from 'vitest';
import { resolveApiBaseUrl, resolveWsBaseUrl } from '../src/lib/url';

describe('Same-origin API & WSS URL resolution', () => {
  it('uses wss on window.location.host in production when VITE_WS_URL is unset or empty', () => {
    expect(
      resolveWsBaseUrl('', true, { protocol: 'https:', host: 'krikbuzz.example.com' }),
    ).toBe('wss://krikbuzz.example.com');
    expect(
      resolveWsBaseUrl(undefined, true, { protocol: 'http:', host: 'localhost:8080' }),
    ).toBe('ws://localhost:8080');
    expect(resolveWsBaseUrl(undefined, false)).toBe('ws://localhost:4001');
  });

  it('uses empty same-origin base URL for API in production when VITE_API_URL is unset', () => {
    expect(resolveApiBaseUrl(undefined, true)).toBe('');
    expect(resolveApiBaseUrl('', true)).toBe('');
    expect(resolveApiBaseUrl(undefined, false)).toBe('http://localhost:4000');
  });
});
