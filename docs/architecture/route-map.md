# API route 對領域的對照表

> 由 `node scripts/gen-route-map.mjs` 自動產生（共 162 支），請不要手動修改；領域與規則見 [domains.md](domains.md)。
> 存取等級是從原始碼推斷（withApi 的 `access` 優先，其次是用到的 `require*` 函式），以整個檔案為單位取最嚴的一個；逐方法的檢查見 `tests/route-auth.test.mjs`。
> 「前端呼叫處」是 src/app（不含 api）、components、hooks、lib/client 中引用這個網址的檔案數。

**withApi 已套用：136 / 162**

## 各領域支數

| 領域 | 支數 | 已用 withApi |
|---|---|---|
| account | 14 | 4 |
| adminContent | 3 | 2 |
| adminCpbl | 24 | 24 |
| adminLeague | 10 | 10 |
| adminSystem | 9 | 9 |
| cron | 4 | 0 |
| draft | 9 | 9 |
| home | 5 | 3 |
| leagueRead | 7 | 7 |
| leagueSettings | 3 | 0 |
| matchup | 5 | 5 |
| membership | 12 | 12 |
| notifications | 4 | 0 |
| offlineDraft | 3 | 3 |
| player | 13 | 13 |
| rating | 3 | 3 |
| roster | 11 | 11 |
| schedule | 2 | 0 |
| standings | 16 | 16 |
| trade | 5 | 5 |

## account（14）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/forgot-password` | POST | 公開 |  | 1 |
| `/api/login` | POST | 公開 |  | 2 |
| `/api/login/unlock` | POST | 公開 |  | 1 |
| `/api/logout` | POST | 公開 |  | 1 |
| `/api/logout-all` | POST | 登入 | ✓ | 1 |
| `/api/register` | POST | 公開 |  | 1 |
| `/api/resend-verification` | POST | 公開 |  | 2 |
| `/api/reset-password` | POST | 公開 |  | 1 |
| `/api/user/onboarding` | POST | 登入 | ✓ | 1 |
| `/api/user/password` | PUT | 登入 | ✓ | 2 |
| `/api/user/profile` | GET, PUT | 登入 |  | 1 |
| `/api/user/rating-privacy` | GET, PATCH | 登入 | ✓ | 1 |
| `/api/username` | GET, POST | 登入 |  | 4 |
| `/api/verify-email` | GET | 公開 |  | 1 |

## adminContent（3）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/admin/announcements` | GET, POST, PUT, DELETE | 登入 | ✓ | 1 |
| `/api/admin/feedback` | GET, POST | 站台管理員 | ✓ | 1 |
| `/api/admin/photo-privacy` | GET, PATCH | 站台管理員 |  | 1 |

## adminCpbl（24）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/admin/cpbl-box-games` | GET | 站台管理員 | ✓ | 1 |
| `/api/admin/cpbl-box-games/ingest` | GET, POST | 站台管理員 | ✓ | 1 |
| `/api/admin/cpbl-live` | GET, POST, PUT | 站台管理員 | ✓ | 1 |
| `/api/admin/cpbl-schedule` | GET, POST, PUT, DELETE | 站台管理員 | ✓ | 1 |
| `/api/admin/cpbl-schedule/bulk` | POST | 站台管理員 | ✓ | 0 |
| `/api/admin/cpbl-schedule/score` | PUT | 站台管理員 | ✓ | 0 |
| `/api/admin/cpbl-transactions` | GET, POST | 站台管理員 | ✓ | 1 |
| `/api/admin/cpbl-transactions/auto` | GET, POST | 站台管理員 | ✓ | 1 |
| `/api/admin/players` | GET, POST, PUT, DELETE | 站台管理員 | ✓ | 1 |
| `/api/admin/players/transfer` | GET, POST, PUT, DELETE | 站台管理員 | ✓ | 1 |
| `/api/admin/starting-lineup` | GET, POST, DELETE | 站台管理員 | ✓ | 1 |
| `/api/admin/starting-pitcher` | GET, POST, DELETE | 站台管理員 | ✓ | 1 |
| `/api/admin/stats-entry-log` | GET, POST | 站台管理員 | ✓ | 1 |
| `/api/admin/stats-entry/batting` | POST | 站台管理員 | ✓ | 1 |
| `/api/admin/stats-entry/cpbl-import` | POST | 站台管理員 | ✓ | 1 |
| `/api/admin/stats-entry/game-registered` | GET | 站台管理員 | ✓ | 1 |
| `/api/admin/stats-entry/pitching` | POST | 站台管理員 | ✓ | 1 |
| `/api/admin/stats-entry/scrape-credits` | GET | 站台管理員 | ✓ | 1 |
| `/api/admin/update-matchup-scores` | POST | 站台管理員 | ✓ | 1 |
| `/api/batting-insert` | POST | 站台管理員 | ✓ | 0 |
| `/api/cpbl/box-cadence` | GET | 登入 | ✓ | 1 |
| `/api/cpbl/game-stats` | GET | 登入 | ✓ | 1 |
| `/api/cpbl/live` | GET | 登入 | ✓ | 1 |
| `/api/pitching-insert` | POST | 站台管理員 | ✓ | 0 |

## adminLeague（10）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/admin/leagues` | GET, PATCH | 站台管理員 | ✓ | 5 |
| `/api/admin/leagues/[leagueId]/final-standings` | GET, POST | 聯盟管理員 | ✓ | 1 |
| `/api/admin/leagues/[leagueId]/members` | GET | 站台管理員 | ✓ | 1 |
| `/api/admin/leagues/[leagueId]/rosters` | GET | 站台管理員 | ✓ | 1 |
| `/api/admin/leagues/[leagueId]/test-flag` | POST | 站台管理員 | ✓ | 1 |
| `/api/admin/leagues/[leagueId]/transactions` | GET | 站台管理員 | ✓ | 1 |
| `/api/admin/leagues/[leagueId]/transfer-manager` | GET, POST | 聯盟成員 | ✓ | 1 |
| `/api/admin/managers` | GET | 站台管理員 | ✓ | 1 |
| `/api/admin/quota` | GET, POST | 站台管理員 | ✓ | 1 |
| `/api/admin/quota/history` | GET | 站台管理員 | ✓ | 1 |

## adminSystem（9）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/admin/cron-health` | GET | 站台管理員 | ✓ | 2 |
| `/api/admin/cron-health/runs` | GET | 站台管理員 | ✓ | 1 |
| `/api/admin/maintenance` | GET, POST | 站台管理員 | ✓ | 1 |
| `/api/admin/notifications-switch` | GET, POST | 站台管理員 | ✓ | 1 |
| `/api/admin/renew-switch` | GET, POST | 站台管理員 | ✓ | 1 |
| `/api/admin/schedule-delay` | POST | 站台管理員 | ✓ | 1 |
| `/api/admin/schedule-weeks` | GET, POST, PUT | 站台管理員 | ✓ | 1 |
| `/api/admin/season-major` | GET, POST, DELETE | 站台管理員 | ✓ | 1 |
| `/api/admin/season-registration` | GET, POST, DELETE | 站台管理員 | ✓ | 1 |

## cron（4）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/cron/cpbl-ingest` | GET | 排程 |  | 1 |
| `/api/cron/notify-push` | GET | 排程 |  | 0 |
| `/api/cron/rating-settle` | GET | 排程 |  | 0 |
| `/api/health` | GET | 公開 |  | 0 |

## draft（9）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/draft-timeline` | GET | 登入 | ✓ | 1 |
| `/api/league/[leagueId]/draft-picks` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/draft-reset` | GET, POST | 聯盟管理員 | ✓ | 1 |
| `/api/league/[leagueId]/draft/init` | POST | 聯盟管理員 | ✓ | 1 |
| `/api/league/[leagueId]/draft/order` | POST | 聯盟管理員 | ✓ | 1 |
| `/api/league/[leagueId]/draft/pick` | POST | 登入 | ✓ | 1 |
| `/api/league/[leagueId]/draft/queue` | GET, POST, PUT, DELETE | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/draft/roster` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/draft/state` | GET | 聯盟成員 | ✓ | 1 |

## home（5）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/announcements` | GET | 公開 |  | 3 |
| `/api/feedback` | GET, POST | 登入 | ✓ | 1 |
| `/api/home/bootstrap` | GET | 登入 | ✓ | 1 |
| `/api/navbar/bootstrap` | GET | 登入 | ✓ | 1 |
| `/api/system-settings/create-league` | GET, POST | 站台管理員 |  | 4 |

## leagueRead（7）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/league/[leagueId]` | GET, DELETE | 聯盟管理員 | ✓ | 19 |
| `/api/league/[leagueId]/overview-bootstrap` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/players-bootstrap` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/roster-bootstrap` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/settings-bootstrap` | GET | 登入 | ✓ | 1 |
| `/api/league/[leagueId]/status` | GET | 聯盟成員 | ✓ | 1 |
| `/api/public-leagues` | GET | 公開 | ✓ | 1 |

## leagueSettings（3）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/league-settings` | GET, POST, PUT | 站台管理員 |  | 13 |
| `/api/league-settings/start-dates` | GET | 公開 |  | 3 |
| `/api/league-settings/weights` | GET, POST, DELETE | 聯盟管理員 |  | 4 |

## matchup（5）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/league/[leagueId]/matchups` | GET | 聯盟成員 | ✓ | 2 |
| `/api/league/[leagueId]/matchups/mine` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/matchups/player-stats` | GET | 聯盟成員 | ✓ | 2 |
| `/api/league/[leagueId]/matchups/stats` | GET | 聯盟成員 | ✓ | 2 |
| `/api/league/[leagueId]/matchups/today-box` | GET | 聯盟成員 | ✓ | 1 |

## membership（12）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/create_league_quota` | GET | 登入 | ✓ | 1 |
| `/api/invites/[inviteId]` | GET, POST | 登入 | ✓ | 1 |
| `/api/league/[leagueId]/invite` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/invites` | GET, POST | 聯盟管理員或站台管理員 | ✓ | 2 |
| `/api/league/[leagueId]/join` | GET, POST | 登入 | ✓ | 1 |
| `/api/league/[leagueId]/join-requests` | GET, POST | 聯盟管理員或站台管理員 | ✓ | 1 |
| `/api/league/[leagueId]/member` | PATCH, DELETE | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/member/role` | PATCH | 聯盟管理員 | ✓ | 1 |
| `/api/league/[leagueId]/renew-info` | GET | 聯盟管理員或站台管理員 | ✓ | 1 |
| `/api/managers/[managerId]/leagues` | GET | 登入 | ✓ | 1 |
| `/api/managers/leagues` | POST | 登入 | ✓ | 1 |
| `/api/transfer-requests/[requestId]` | GET, POST | 登入 | ✓ | 1 |

## notifications（4）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/notifications` | GET, POST | 登入 |  | 3 |
| `/api/notifications/count` | GET | 登入 |  | 1 |
| `/api/notifications/prefs` | GET, PUT | 登入 |  | 1 |
| `/api/notifications/push` | POST, DELETE | 登入 |  | 2 |

## offlineDraft（3）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/league/[leagueId]/offline-draft` | GET, POST, PUT | 聯盟管理員 | ✓ | 1 |
| `/api/league/[leagueId]/offline-draft/discard` | POST | 聯盟管理員 | ✓ | 0 |
| `/api/league/[leagueId]/offline-draft/submit` | POST | 聯盟管理員 | ✓ | 0 |

## player（13）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/league/[leagueId]/player-basic` | GET | 聯盟成員 | ✓ | 2 |
| `/api/league/[leagueId]/player-detail` | GET | 聯盟成員 | ✓ | 1 |
| `/api/player-names` | GET | 登入 | ✓ | 1 |
| `/api/playerslist` | GET, POST | 站台管理員 | ✓ | 4 |
| `/api/playerStats` | POST | 公開 | ✓ | 6 |
| `/api/playerStats/batting-summary` | GET | 公開 | ✓ | 4 |
| `/api/playerStats/daily-batting` | POST | 公開 | ✓ | 3 |
| `/api/playerStats/daily-pitching` | POST | 公開 | ✓ | 3 |
| `/api/playerStats/game-day-status` | GET | 公開 | ✓ | 3 |
| `/api/playerStats/pitching-summary` | GET | 公開 | ✓ | 4 |
| `/api/playerStats/player/[playerId]` | GET | 公開 | ✓ | 0 |
| `/api/playerStats/recent-games` | GET | 公開 | ✓ | 0 |
| `/api/starting-status` | GET | 公開 | ✓ | 4 |

## rating（3）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/league/[leagueId]/ratings` | GET | 聯盟成員 | ✓ | 1 |
| `/api/ratings/leaderboard` | GET | 登入 | ✓ | 1 |
| `/api/ratings/me` | GET | 登入 | ✓ | 1 |

## roster（11）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/league/[leagueId]/acquisitions` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/acquisitions/bulk` | POST | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/ownership` | GET, POST, DELETE | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/roster` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/roster/move` | POST | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/transaction/add-drop` | POST | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/transactions` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/weekly-ip` | GET | 聯盟成員 | ✓ | 1 |
| `/api/waiver_claims` | POST | 聯盟成員 | ✓ | 1 |
| `/api/waiver_claims/manage` | GET, PUT, DELETE | 聯盟成員 | ✓ | 1 |
| `/api/watched` | GET, POST, DELETE | 聯盟成員 | ✓ | 1 |

## schedule（2）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/cpbl-schedule` | GET | 公開 |  | 1 |
| `/api/schedule-dates` | GET | 公開 |  | 2 |

## standings（16）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/history` | GET | 登入 | ✓ | 1 |
| `/api/history/[leagueId]` | GET | 登入 | ✓ | 1 |
| `/api/history/[leagueId]/available` | GET | 公開 | ✓ | 1 |
| `/api/history/[leagueId]/draft` | GET | 登入 | ✓ | 1 |
| `/api/history/[leagueId]/matchups` | GET | 登入 | ✓ | 1 |
| `/api/history/[leagueId]/series` | GET | 登入 | ✓ | 1 |
| `/api/history/[leagueId]/transactions` | GET | 登入 | ✓ | 1 |
| `/api/league/[leagueId]/final-standings` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/finalized` | PATCH | 聯盟管理員 | ✓ | 1 |
| `/api/league/[leagueId]/playoff-matchups` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/playoff-plan` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/rankings` | GET | 聯盟成員 | ✓ | 2 |
| `/api/league/[leagueId]/record-book` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/standings` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/standings/live` | GET | 聯盟成員 | ✓ | 1 |
| `/api/league/[leagueId]/team-rankings` | GET | 聯盟成員 | ✓ | 1 |

## trade（5）

| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |
|---|---|---|---|---|
| `/api/trade/count` | GET | 登入 | ✓ | 1 |
| `/api/trade/list` | GET | 登入 | ✓ | 2 |
| `/api/trade/pending` | GET, POST | 聯盟成員 | ✓ | 2 |
| `/api/trade/respond` | POST | 聯盟成員 | ✓ | 1 |
| `/api/trade/veto` | POST | 聯盟成員 | ✓ | 1 |
