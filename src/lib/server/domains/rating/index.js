import 'server-only'
// 玩家積分領域的對外入口：route 只能 import 這個檔（規範見 docs/architecture/domains.md）。
export { settleRatings, createSettleRatings } from './service.js'
export { getLeagueRatings, createGetLeagueRatings } from './leagueRatings.js'
export { getLeaderboard, getRatingPrivacy, setRatingPrivacy, createLeaderboardService } from './leaderboard.js'
export { getMyRating, createGetMyRating } from './personal.js'
