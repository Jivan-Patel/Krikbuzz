# API Contract (Phase 2)

Base URL: `/api`

## Endpoints
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Health check (`{ "status": "ok" }`) |
| `POST` | `/api/auth/signup` | Public | Register a `fan` user |
| `POST` | `/api/auth/login` | Public | Authenticate user |
| `GET` | `/api/auth/me` | Bearer JWT | Get current authenticated user |
| `GET` | `/api/matches` | Public | List matches (`?status=`, `?source=`) |
| `GET` | `/api/matches/:id` | Public | Full match detail, scorecards & recent balls |
| `GET` | `/api/matches/:id/balls` | Public | Ordered deliveries (`?since=<seq>&limit=`) |
| `POST` | `/api/matches` | `admin` | Create a new match with default 11-player squads |
| `POST` | `/api/matches/:id/simulate` | `admin` | Control simulation (`start`, `pause`, `resume`, `step`, `stop`, `set_speed`) |
| `POST` | `/api/matches/:id/sync` | `admin` | Toggle external provider sync for real matches |
| `POST` | `/api/matches/:id/predictions` | `fan` / `admin` | Submit over runs prediction (`0-5`, `6-10`, `11+`) |
| `GET` | `/api/matches/:id/predictions/me` | `fan` / `admin` | Current user's predictions for a match |
| `GET` | `/api/predictions/me` | `fan` / `admin` | Current user's paginated prediction history |
| `GET` | `/api/matches/:id/leaderboard` | Public | Paginated match prediction leaderboard |
| `GET` | `/api/leaderboard` | Public | Paginated global prediction leaderboard |
| `GET` | `/api/matches/:id/chat` | Public | Fetch recent match chat (`?before=<id>&limit=`) |
| `POST` | `/api/matches/:id/chat` | `fan` / `admin` | Send chat message (5/10s limit, `422` moderation) |
| `DELETE` | `/api/matches/:id/chat/:messageId` | `admin` | Soft-delete a chat message |
| `POST` | `/api/matches/:id/chat/moderate` | `admin` | Mute/unmute/ban user or toggle chat room |
| `GET` | `/api/matches/:id/ai` | Public | Fetch AI ball commentaries and match summaries |
| `POST` | `/api/matches/:id/ask` | `fan` / `admin` | Grounded Ask the Match Q&A powered by Gemini |

## Error Format
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable message",
    "details": [{ "field": "email", "message": "Invalid email address" }]
  }
}
```
