# API 一覽表

> 由 `node scripts/gen-api-list.mjs` 自動產生（共 162 支），請不要手動修改。
> 命名規則見 [api-naming.md](api-naming.md)。

## /api/admin（41）

| 網址 | 方法 |
|---|---|
| `/api/admin/announcements` | GET, POST, PUT, DELETE |
| `/api/admin/cpbl-box-games` | GET |
| `/api/admin/cpbl-box-games/ingest` | GET, POST |
| `/api/admin/cpbl-live` | GET, POST, PUT |
| `/api/admin/cpbl-schedule` | GET, POST, PUT, DELETE |
| `/api/admin/cpbl-schedule/bulk` | POST |
| `/api/admin/cpbl-schedule/score` | PUT |
| `/api/admin/cpbl-transactions` | GET, POST |
| `/api/admin/cpbl-transactions/auto` | GET, POST |
| `/api/admin/cron-health` | GET |
| `/api/admin/cron-health/runs` | GET |
| `/api/admin/feedback` | GET, POST |
| `/api/admin/leagues` | GET, PATCH |
| `/api/admin/leagues/[leagueId]/final-standings` | GET, POST |
| `/api/admin/leagues/[leagueId]/members` | GET |
| `/api/admin/leagues/[leagueId]/rosters` | GET |
| `/api/admin/leagues/[leagueId]/test-flag` | POST |
| `/api/admin/leagues/[leagueId]/transactions` | GET |
| `/api/admin/leagues/[leagueId]/transfer-manager` | GET, POST |
| `/api/admin/maintenance` | GET, POST |
| `/api/admin/managers` | GET |
| `/api/admin/notifications-switch` | GET, POST |
| `/api/admin/photo-privacy` | GET, PATCH |
| `/api/admin/players` | GET, POST, PUT, DELETE |
| `/api/admin/players/transfer` | GET, POST, PUT, DELETE |
| `/api/admin/quota` | GET, POST |
| `/api/admin/quota/history` | GET |
| `/api/admin/renew-switch` | GET, POST |
| `/api/admin/schedule-delay` | POST |
| `/api/admin/schedule-weeks` | GET, POST, PUT |
| `/api/admin/season-major` | GET, POST, DELETE |
| `/api/admin/season-registration` | GET, POST, DELETE |
| `/api/admin/starting-lineup` | GET, POST, DELETE |
| `/api/admin/starting-pitcher` | GET, POST, DELETE |
| `/api/admin/stats-entry-log` | GET, POST |
| `/api/admin/stats-entry/batting` | POST |
| `/api/admin/stats-entry/cpbl-import` | POST |
| `/api/admin/stats-entry/game-registered` | GET |
| `/api/admin/stats-entry/pitching` | POST |
| `/api/admin/stats-entry/scrape-credits` | GET |
| `/api/admin/update-matchup-scores` | POST |

## /api/announcements（1）

| 網址 | 方法 |
|---|---|
| `/api/announcements` | GET |

## /api/batting-insert（1）

| 網址 | 方法 |
|---|---|
| `/api/batting-insert` | POST |

## /api/cpbl-schedule（1）

| 網址 | 方法 |
|---|---|
| `/api/cpbl-schedule` | GET |

## /api/cpbl（3）

| 網址 | 方法 |
|---|---|
| `/api/cpbl/box-cadence` | GET |
| `/api/cpbl/game-stats` | GET |
| `/api/cpbl/live` | GET |

## /api/create_league_quota（1）

| 網址 | 方法 |
|---|---|
| `/api/create_league_quota` | GET |

## /api/cron（3）

| 網址 | 方法 |
|---|---|
| `/api/cron/cpbl-ingest` | GET |
| `/api/cron/notify-push` | GET |
| `/api/cron/rating-settle` | GET |

## /api/draft-timeline（1）

| 網址 | 方法 |
|---|---|
| `/api/draft-timeline` | GET |

## /api/feedback（1）

| 網址 | 方法 |
|---|---|
| `/api/feedback` | GET, POST |

## /api/forgot-password（1）

| 網址 | 方法 |
|---|---|
| `/api/forgot-password` | POST |

## /api/health（1）

| 網址 | 方法 |
|---|---|
| `/api/health` | GET |

## /api/history（7）

| 網址 | 方法 |
|---|---|
| `/api/history` | GET |
| `/api/history/[leagueId]` | GET |
| `/api/history/[leagueId]/available` | GET |
| `/api/history/[leagueId]/draft` | GET |
| `/api/history/[leagueId]/matchups` | GET |
| `/api/history/[leagueId]/series` | GET |
| `/api/history/[leagueId]/transactions` | GET |

## /api/home（1）

| 網址 | 方法 |
|---|---|
| `/api/home/bootstrap` | GET |

## /api/invites（1）

| 網址 | 方法 |
|---|---|
| `/api/invites/[inviteId]` | GET, POST |

## /api/league-settings（3）

| 網址 | 方法 |
|---|---|
| `/api/league-settings` | GET, POST, PUT |
| `/api/league-settings/start-dates` | GET |
| `/api/league-settings/weights` | GET, POST, DELETE |

## /api/league（49）

| 網址 | 方法 |
|---|---|
| `/api/league/[leagueId]` | GET, DELETE |
| `/api/league/[leagueId]/acquisitions` | GET |
| `/api/league/[leagueId]/acquisitions/bulk` | POST |
| `/api/league/[leagueId]/draft-picks` | GET |
| `/api/league/[leagueId]/draft-reset` | GET, POST |
| `/api/league/[leagueId]/draft/init` | POST |
| `/api/league/[leagueId]/draft/order` | POST |
| `/api/league/[leagueId]/draft/pick` | POST |
| `/api/league/[leagueId]/draft/queue` | GET, POST, PUT, DELETE |
| `/api/league/[leagueId]/draft/roster` | GET |
| `/api/league/[leagueId]/draft/state` | GET |
| `/api/league/[leagueId]/final-standings` | GET |
| `/api/league/[leagueId]/finalized` | PATCH |
| `/api/league/[leagueId]/invite` | GET |
| `/api/league/[leagueId]/invites` | GET, POST |
| `/api/league/[leagueId]/join` | GET, POST |
| `/api/league/[leagueId]/join-requests` | GET, POST |
| `/api/league/[leagueId]/matchups` | GET |
| `/api/league/[leagueId]/matchups/mine` | GET |
| `/api/league/[leagueId]/matchups/player-stats` | GET |
| `/api/league/[leagueId]/matchups/stats` | GET |
| `/api/league/[leagueId]/matchups/today-box` | GET |
| `/api/league/[leagueId]/member` | PATCH, DELETE |
| `/api/league/[leagueId]/member/role` | PATCH |
| `/api/league/[leagueId]/offline-draft` | GET, POST, PUT |
| `/api/league/[leagueId]/offline-draft/discard` | POST |
| `/api/league/[leagueId]/offline-draft/submit` | POST |
| `/api/league/[leagueId]/overview-bootstrap` | GET |
| `/api/league/[leagueId]/ownership` | GET, POST, DELETE |
| `/api/league/[leagueId]/player-basic` | GET |
| `/api/league/[leagueId]/player-detail` | GET |
| `/api/league/[leagueId]/players-bootstrap` | GET |
| `/api/league/[leagueId]/playoff-matchups` | GET |
| `/api/league/[leagueId]/playoff-plan` | GET |
| `/api/league/[leagueId]/rankings` | GET |
| `/api/league/[leagueId]/ratings` | GET |
| `/api/league/[leagueId]/record-book` | GET |
| `/api/league/[leagueId]/renew-info` | GET |
| `/api/league/[leagueId]/roster` | GET |
| `/api/league/[leagueId]/roster-bootstrap` | GET |
| `/api/league/[leagueId]/roster/move` | POST |
| `/api/league/[leagueId]/settings-bootstrap` | GET |
| `/api/league/[leagueId]/standings` | GET |
| `/api/league/[leagueId]/standings/live` | GET |
| `/api/league/[leagueId]/status` | GET |
| `/api/league/[leagueId]/team-rankings` | GET |
| `/api/league/[leagueId]/transaction/add-drop` | POST |
| `/api/league/[leagueId]/transactions` | GET |
| `/api/league/[leagueId]/weekly-ip` | GET |

## /api/login（2）

| 網址 | 方法 |
|---|---|
| `/api/login` | POST |
| `/api/login/unlock` | POST |

## /api/logout（1）

| 網址 | 方法 |
|---|---|
| `/api/logout` | POST |

## /api/logout-all（1）

| 網址 | 方法 |
|---|---|
| `/api/logout-all` | POST |

## /api/managers（2）

| 網址 | 方法 |
|---|---|
| `/api/managers/[managerId]/leagues` | GET |
| `/api/managers/leagues` | POST |

## /api/navbar（1）

| 網址 | 方法 |
|---|---|
| `/api/navbar/bootstrap` | GET |

## /api/notifications（4）

| 網址 | 方法 |
|---|---|
| `/api/notifications` | GET, POST |
| `/api/notifications/count` | GET |
| `/api/notifications/prefs` | GET, PUT |
| `/api/notifications/push` | POST, DELETE |

## /api/pitching-insert（1）

| 網址 | 方法 |
|---|---|
| `/api/pitching-insert` | POST |

## /api/player-names（1）

| 網址 | 方法 |
|---|---|
| `/api/player-names` | GET |

## /api/playerslist（1）

| 網址 | 方法 |
|---|---|
| `/api/playerslist` | GET, POST |

## /api/playerStats（8）

| 網址 | 方法 |
|---|---|
| `/api/playerStats` | POST |
| `/api/playerStats/batting-summary` | GET |
| `/api/playerStats/daily-batting` | POST |
| `/api/playerStats/daily-pitching` | POST |
| `/api/playerStats/game-day-status` | GET |
| `/api/playerStats/pitching-summary` | GET |
| `/api/playerStats/player/[playerId]` | GET |
| `/api/playerStats/recent-games` | GET |

## /api/public-leagues（1）

| 網址 | 方法 |
|---|---|
| `/api/public-leagues` | GET |

## /api/ratings（2）

| 網址 | 方法 |
|---|---|
| `/api/ratings/leaderboard` | GET |
| `/api/ratings/me` | GET |

## /api/register（1）

| 網址 | 方法 |
|---|---|
| `/api/register` | POST |

## /api/resend-verification（1）

| 網址 | 方法 |
|---|---|
| `/api/resend-verification` | POST |

## /api/reset-password（1）

| 網址 | 方法 |
|---|---|
| `/api/reset-password` | POST |

## /api/schedule-dates（1）

| 網址 | 方法 |
|---|---|
| `/api/schedule-dates` | GET |

## /api/starting-status（1）

| 網址 | 方法 |
|---|---|
| `/api/starting-status` | GET |

## /api/system-settings（1）

| 網址 | 方法 |
|---|---|
| `/api/system-settings/create-league` | GET, POST |

## /api/trade（5）

| 網址 | 方法 |
|---|---|
| `/api/trade/count` | GET |
| `/api/trade/list` | GET |
| `/api/trade/pending` | GET, POST |
| `/api/trade/respond` | POST |
| `/api/trade/veto` | POST |

## /api/transfer-requests（1）

| 網址 | 方法 |
|---|---|
| `/api/transfer-requests/[requestId]` | GET, POST |

## /api/user（4）

| 網址 | 方法 |
|---|---|
| `/api/user/onboarding` | POST |
| `/api/user/password` | PUT |
| `/api/user/profile` | GET, PUT |
| `/api/user/rating-privacy` | GET, PATCH |

## /api/username（1）

| 網址 | 方法 |
|---|---|
| `/api/username` | GET, POST |

## /api/verify-email（1）

| 網址 | 方法 |
|---|---|
| `/api/verify-email` | GET |

## /api/waiver_claims（2）

| 網址 | 方法 |
|---|---|
| `/api/waiver_claims` | POST |
| `/api/waiver_claims/manage` | GET, PUT, DELETE |

## /api/watched（1）

| 網址 | 方法 |
|---|---|
| `/api/watched` | GET, POST, DELETE |

