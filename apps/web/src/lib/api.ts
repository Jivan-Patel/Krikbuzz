import type {
  ApiErrorResponse,
  AskMatchInput,
  AskMatchResponse,
  AuthResponse,
  BallsResponse,
  ChatHistoryResponse,
  CreateMatchInput,
  HealthResponse,
  LeaderboardResponse,
  LoginInput,
  MatchAiResponse,
  MatchDetailResponse,
  MatchListResponse,
  MatchStatus,
  MeResponse,
  MyPredictionsResponse,
  SendChatInput,
  SendChatResponse,
  SignupInput,
  SimulateActionInput,
  SimulateResponse,
  SubmitPredictionInput,
  SubmitPredictionResponse,
} from '@krikbuzz/shared';
import { useAuthStore } from '../store/auth';
import { resolveApiBaseUrl } from './url';

const API_BASE_URL = resolveApiBaseUrl();

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const token = useAuthStore.getState().token;
  const headers = new Headers(init?.headers);
  headers.set('Content-Type', 'application/json');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    if (response.status === 401 && token) {
      useAuthStore.getState().logout();
    }

    let code = 'REQUEST_FAILED';
    let message = 'Something went wrong';
    try {
      const errBody = (await response.json()) as ApiErrorResponse;
      if (errBody?.error) {
        code = errBody.error.code;
        message = errBody.error.message;
      }
    } catch {
      // Ignore non-JSON error bodies
    }

    throw new ApiClientError(response.status, code, message);
  }

  return (await response.json()) as T;
}

export const api = {
  health: () => requestJson<HealthResponse>('/api/health'),
  signup: (input: SignupInput) =>
    requestJson<AuthResponse>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  login: (input: LoginInput) =>
    requestJson<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  me: () => requestJson<MeResponse>('/api/auth/me'),
  listMatches: (status?: MatchStatus) => {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return requestJson<MatchListResponse>(`/api/matches${query}`);
  },
  getMatch: (id: string) => requestJson<MatchDetailResponse>(`/api/matches/${encodeURIComponent(id)}`),
  getBalls: (id: string, since = 0) =>
    requestJson<BallsResponse>(`/api/matches/${encodeURIComponent(id)}/balls?since=${since}`),
  createMatch: (input: CreateMatchInput) =>
    requestJson<MatchDetailResponse>('/api/matches', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  simulateMatch: (id: string, input: SimulateActionInput) =>
    requestJson<SimulateResponse>(`/api/matches/${encodeURIComponent(id)}/simulate`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  submitPrediction: (matchId: string, input: SubmitPredictionInput) =>
    requestJson<SubmitPredictionResponse>(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getMatchPredictionsMe: (matchId: string) =>
    requestJson<MyPredictionsResponse>(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`),
  getMyPredictions: (page = 1, limit = 20) =>
    requestJson<MyPredictionsResponse>(`/api/predictions/me?page=${page}&limit=${limit}`),
  getMatchLeaderboard: (matchId: string, page = 1, limit = 20) =>
    requestJson<LeaderboardResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard?page=${page}&limit=${limit}`,
    ),
  getGlobalLeaderboard: (page = 1, limit = 20) =>
    requestJson<LeaderboardResponse>(`/api/leaderboard?page=${page}&limit=${limit}`),
  getChatHistory: (matchId: string, before?: string, limit = 30) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set('before', before);
    return requestJson<ChatHistoryResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/chat?${params.toString()}`,
    );
  },
  sendChatMessage: (matchId: string, input: SendChatInput) =>
    requestJson<SendChatResponse>(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deleteChatMessage: (matchId: string, messageId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat/${encodeURIComponent(messageId)}`,
      { method: 'DELETE' },
    ),
  getMatchAi: (matchId: string) =>
    requestJson<MatchAiResponse>(`/api/matches/${encodeURIComponent(matchId)}/ai`),
  askMatch: (matchId: string, input: AskMatchInput) =>
    requestJson<AskMatchResponse>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getProviderStatus: () =>
    requestJson<{
      source: string;
      configured: boolean;
      autoSyncEnabled: boolean;
      lastDiscoveryAt: string | null;
      lastError: string | null;
      quotaUsedToday: number;
      quotaLimit: number;
    }>('/api/admin/provider'),
  toggleProviderAutoSync: (autoSyncEnabled: boolean) =>
    requestJson<{ autoSyncEnabled: boolean }>('/api/admin/provider/toggle', {
      method: 'POST',
      body: JSON.stringify({ autoSyncEnabled }),
    }),
  triggerProviderSync: () =>
    requestJson<{ synced: number }>('/api/admin/provider/sync', {
      method: 'POST',
    }),
};
