export function resolveApiBaseUrl(
  envApiUrl: string | undefined = import.meta.env.VITE_API_URL,
  isProd: boolean = import.meta.env.PROD,
): string {
  if (envApiUrl !== undefined) {
    return envApiUrl;
  }
  return isProd ? '' : 'http://localhost:4000';
}

export function resolveWsBaseUrl(
  envWsUrl: string | undefined = import.meta.env.VITE_WS_URL,
  isProd: boolean = import.meta.env.PROD,
  loc: { protocol: string; host: string } | undefined = typeof window !== 'undefined'
    ? window.location
    : undefined,
): string {
  if (envWsUrl && envWsUrl.trim().length > 0) {
    return envWsUrl;
  }
  if (isProd && loc) {
    const protocol = loc.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${loc.host}`;
  }
  return 'ws://localhost:4001';
}
