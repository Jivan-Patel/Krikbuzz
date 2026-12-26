# Database Design (Phase 2)

Primary database: **PostgreSQL** managed via **Prisma ORM** (`apps/api/prisma/schema.prisma`).

## Models
- `User` (`users`): `id`, `name`, `email` (unique, normalized lowercase), `passwordHash` (Argon2id), `role` (`fan` | `admin`), timestamps.
- `Match` (`matches`): `id`, `title`, `teamA`, `teamB`, `status` (`upcoming` | `live` | `completed`), `source` (`SIMULATOR` | `CRICKET_DATA` | `SPORTMONKS`), `externalId`, `tournament`, `venue`, `oversLimit`, `maxWickets`, `currentInnings`, `nextSeq`, `winner`, `resultText`, `simStatus`, `simIntervalMs`, timestamps.
- `MatchPlayer` (`match_players`): `id`, `matchId`, `team`, `name`, `battingOrder`, `canBowl`, batting stats (`runs`, `ballsFaced`, `fours`, `sixes`, `isOut`, `dismissalText`), bowling stats (`bowlingBalls`, `runsConceded`, `wicketsTaken`).
- `Innings` (`innings`): `id`, `matchId`, `inningsNumber`, `battingTeam`, `bowlingTeam`, `runs`, `wickets`, `legalBalls`, `extrasTotal`, `wides`, `noBalls`, `byes`, `legByes`, `targetRuns`, `strikerName`, `nonStrikerName`, `bowlerName`, `isCompleted`, timestamps.
- `Ball` (`balls`): `id`, `matchId`, `inningsId`, `seq`, `over`, `ballInOver`, `batter`, `nonStriker`, `bowler`, `runs`, `extraRuns`, `totalRuns`, `extraType`, `isWicket`, `wicketType`, `dismissedPlayer`, `isLegal`, `commentary`, `rawPayload`, `externalEventId`, timestamps.

## Key Constraints & Indexes
- `users.email` unique
- `matches(source, external_id)` unique, `matches(status)` indexed
- `match_players(match_id, team, name)` unique, `match_players(match_id, team, batting_order)` indexed
- `innings(match_id, innings_number)` unique
- `balls(match_id, seq)` unique, `balls(match_id, external_event_id)` unique, `balls(match_id, innings_id)` indexed
